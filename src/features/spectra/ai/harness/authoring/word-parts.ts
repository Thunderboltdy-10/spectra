import { contentsBlocks, isContentsTitle, renumberedField, wordSeqField, type WordCaptionLabel } from "../../../editor/word-fields";
import { captionNumberIn, serializeInline, type PmNode } from "./markdown";
import type { IdFactory } from "./shared";

/*
 * What a document holds that only Word has a name for, made from the plain
 * Markdown that asks for it: [[toc]] becomes Word's own table of contents, and
 * the number of a caption in a Word file is Word's own, so Word keeps counting.
 */

const plainText = (node: PmNode) => serializeInline(node.content).replace(/[*_~=`]/g, "").trim();

/** [[toc]] becomes a contents page of the headings written after it, under the title it already has or one of its own. */
export function withContents(nodes: PmNode[], ids: IdFactory, styles?: unknown): PmNode[] {
  if (!nodes.some((node) => node.type === "__toc")) return nodes;
  return nodes.flatMap((node, index) => {
    if (node.type !== "__toc") return [node];
    const headings = nodes.slice(index + 1).filter((after) => after.type === "heading").map((after) => ({ title: plainText(after), level: Number(after.attrs?.level) || 1 }));
    const before = nodes[index - 1];
    const titled = !(before && ["heading", "paragraph"].includes(before.type) && isContentsTitle(plainText(before)));
    return contentsBlocks(headings, { fieldId: ids("toc"), styles, titled }) as PmNode[];
  });
}

const NUMBERED = /^(Figure|Table|Equation)\s+(\d+)(?!\d|\.\d)/iu;

/** A caption written as words ("Table 2: …"), with its number made Word's own. */
function withField(node: PmNode, ids: IdFactory): PmNode {
  const [first, ...rest] = node.content ?? [];
  const match = first?.type === "text" ? NUMBERED.exec(first.text ?? "") : null;
  if (!match) return node;
  const label = (["Figure", "Table", "Equation"] as const).find((name) => name.toLowerCase() === match[1]!.toLowerCase()) as WordCaptionLabel;
  const after = first!.text!.slice(match[0].length);
  return {
    ...node,
    content: [
      { ...first!, text: `${label} ` },
      { type: "wordField", attrs: { native: wordSeqField(label, Number(match[2]), ids("caption")) } },
      ...(after ? [{ ...first!, text: after }] : []),
      ...rest,
    ],
  };
}

/**
 * The captions of a Word file, counted: a new one takes its place among those
 * there, and the ones after it move on, as Word itself does with its fields.
 * `isCaption` tells which paragraphs are captions.
 */
export function withCountedCaptions(nodes: PmNode[], isCaption: (node: PmNode) => boolean, ids: IdFactory): PmNode[] {
  let made = false;
  const captions = nodes.map((node) => {
    if (node.type !== "paragraph" || captionNumberIn(node) || !isCaption(node)) return node;
    const next = withField(node, ids);
    made ||= next !== node;
    return next;
  });
  if (!made) return nodes;
  const counts = new Map<string, number>();
  return captions.map((node) => {
    const caption = captionNumberIn(node);
    if (!caption) return node;
    const number = (counts.get(caption.label) ?? 0) + 1;
    counts.set(caption.label, number);
    const field = node.content![caption.index]!;
    const native = field.attrs!.native as { text?: unknown; xml?: unknown };
    if (String(native.text ?? "").trim() === String(number)) return node;
    const counted = renumberedField(native, number);
    if (!counted) return node;
    return { ...node, content: node.content!.map((child, index) => (index === caption.index ? { ...field, attrs: { ...field.attrs, native: counted } } : child)) };
  });
}
