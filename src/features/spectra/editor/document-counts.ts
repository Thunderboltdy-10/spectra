import { getText, getTextSerializersFromSchema } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/*
 * The words and characters of a document, for its status line. Each block is
 * counted once and remembered: an edit makes a new node only for the block it
 * is in, so a keystroke counts one paragraph however long the document is.
 */

export type TextCounts = { words: number; characters: number };

export function countText(text: string): TextCounts {
  return { words: text.match(/\S+/g)?.length ?? 0, characters: text.replace(/\n/g, "").length };
}

const counted = new WeakMap<ProseMirrorNode, TextCounts>();

export function documentCounts(doc: ProseMirrorNode): TextCounts {
  let words = 0;
  let characters = 0;
  let serializers: ReturnType<typeof getTextSerializersFromSchema> | undefined;
  doc.forEach((block) => {
    let counts = counted.get(block);
    if (!counts) {
      serializers ??= getTextSerializersFromSchema(doc.type.schema);
      counts = countText(getText(doc.type.create(null, block), { blockSeparator: "\n", textSerializers: serializers }));
      counted.set(block, counts);
    }
    words += counts.words;
    characters += counts.characters;
  });
  return { words, characters };
}
