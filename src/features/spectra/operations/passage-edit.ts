import * as z from "zod";
import { documentBlocksFromJson, documentContentToProseMirrorJson, type DocumentJsonNode } from "../lenses/document-projection";

/*
 * A change to one passage of a document, kept as just that: the block as it
 * was read, and the blocks that go in its place (or after it). It is applied to
 * the newest saved document, on the way in and again where the save is
 * admitted, so what others wrote elsewhere meanwhile stays. If the passage
 * itself is no longer as it was read, nothing is written.
 */

const node = z.object({ type: z.string().min(1).max(80) }).loose();

export const passageEditSchema = z
  .object({
    block: z.string().min(1).max(200),
    was: node,
    how: z.enum(["replace", "insert_after"]),
    blocks: z.array(node).min(1).max(400),
  })
  .strict();

export type PassageEdit = z.infer<typeof passageEditSchema>;

export const PASSAGE_CHANGED = "AI_ARTIFACT_PASSAGE_CHANGED";

/** The same block however it was stored: key order and empty attributes say nothing. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== null && entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, plain(entry)]),
  );
}

const blockId = (value: DocumentJsonNode) => (value.attrs as { blockId?: unknown } | undefined)?.blockId;

export function applyPassageEdit(content: unknown, input: unknown): Record<string, unknown> {
  const edit = passageEditSchema.parse(input);
  const document = documentContentToProseMirrorJson(content as Record<string, unknown>) as DocumentJsonNode;
  const blocks = document.content ?? [];
  const at = blocks.findIndex((entry) => blockId(entry) === edit.block);
  if (at < 0 || JSON.stringify(plain(blocks[at])) !== JSON.stringify(plain(edit.was)))
    throw new Error(`${PASSAGE_CHANGED}: The passage changed before this edit was saved.`);
  const written = edit.blocks as unknown as DocumentJsonNode[];
  const next = {
    ...document,
    content: [...blocks.slice(0, edit.how === "replace" ? at : at + 1), ...written, ...blocks.slice(at + 1)],
  } as DocumentJsonNode;
  // The outline is worked out again from the blocks.
  const { outline: _outline, ...rest } = content as Record<string, unknown>;
  return { ...rest, tiptap: next, blocks: documentBlocksFromJson(next) };
}
