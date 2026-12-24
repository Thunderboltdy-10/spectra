import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/**
 * A Word caption's number: a real `SEQ` field, so Word keeps counting the
 * figures itself, written with the number it has where it is inserted.
 */

/** Written out, so what only needs the shape of a field does not load the whole Word library. */
const WML_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export type WordCaptionLabel = "Figure" | "Table" | "Equation";

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function seqInstruction(label: WordCaptionLabel) {
  return `SEQ ${label} \\* ARABIC`;
}

/** The field Spectra carries for a new caption number, in the shape the Word lens writes back. */
export function wordSeqField(label: WordCaptionLabel, number: number, fieldId: string) {
  const instruction = seqInstruction(label);
  const text = String(number);
  return {
    kind: "field" as const,
    fieldId,
    instruction,
    text,
    xml:
      `<w:fieldRuns xmlns:w="${WML_NAMESPACE}">` +
      `<w:fldSimple w:instr=" ${escapeXml(instruction)} "><w:r><w:rPr><w:noProof/></w:rPr><w:t>${text}</w:t></w:r></w:fldSimple>` +
      `</w:fieldRuns>`,
  };
}

export const TOC_INSTRUCTION = String.raw`TOC \o "1-3" \h \z \u`;

/**
 * Word's own table of contents. The list it carries is for whatever does not
 * lay the pages out itself (a preview, Google Docs): the headings, one to a
 * line, with the pages the document's own page has counted. The field is marked
 * out of date, so Word rebuilds it with links the next time it opens.
 */
export function wordTocField(headings: ReadonlyArray<{ title: string; level: number; page?: number | null }>, fieldId: string) {
  const listed = headings.filter((heading) => heading.level <= 3 && heading.title.trim());
  const least = Math.min(...listed.map((heading) => heading.level));
  const lines: Array<{ words: string; page?: number | null }> = listed.map((heading) => ({ words: "\u2003".repeat(heading.level - least) + heading.title.trim(), page: heading.page }));
  const shown = lines.length ? lines : [{ words: "Word fills in the contents when it next opens this document." }];
  const runs = shown
    .map(({ words, page }, index) => `<w:r>${index ? "<w:br/>" : ""}<w:t xml:space="preserve">${escapeXml(words)}</w:t>${page ? `<w:tab/><w:t>${page}</w:t>` : ""}</w:r>`)
    .join("");
  return {
    kind: "field" as const,
    fieldId,
    instruction: TOC_INSTRUCTION,
    text: shown.map(({ words, page }) => (page ? `${words}\t${page}` : words)).join("\n"),
    xml: `<w:fieldRuns xmlns:w="${WML_NAMESPACE}"><w:fldSimple w:instr=" ${escapeXml(TOC_INSTRUCTION)} " w:dirty="true">${runs}</w:fldSimple></w:fieldRuns>`,
  };
}

/** Whether a contents field is a list Spectra wrote, which it keeps up; one Word laid out is Word's. */
export function isOwnContents(native: unknown): native is { fieldId: string; text: string; xml: string } {
  const { fieldId, instruction, text, xml } = (native ?? {}) as Record<string, unknown>;
  return typeof fieldId === "string" && instruction === TOC_INSTRUCTION && typeof text === "string" && typeof xml === "string" && /<w:fldSimple\s[^>]*w:dirty="true"/u.test(xml);
}

/** Whether a field code is a table of contents. */
export function isTocField(instruction: unknown) {
  return typeof instruction === "string" && /^\s*TOC(?:\s|$)/iu.test(instruction);
}

const CONTENTS_TITLE = /^(?:table of contents|contents(?: page)?|[ií]ndice|tabla de contenidos?|sommaire|table des mati[eè]res|inhalt(?:sverzeichnis)?)\s*:?$/iu;

/** Whether words are the title of a contents page, which the contents themselves leave out. */
export const isContentsTitle = (text: string) => CONTENTS_TITLE.test(text.trim());

/**
 * A contents page: its title, in Word's style for one when the document has it,
 * and the field that lists the headings. `titled` is false where a title stands before it.
 */
export function contentsBlocks(
  headings: ReadonlyArray<{ title: string; level: number }>,
  { fieldId, styles, titled = true }: { fieldId: string; styles?: unknown; titled?: boolean },
) {
  const paragraphs = (styles as { paragraph?: Record<string, { name?: unknown }> } | null | undefined)?.paragraph ?? {};
  const own = Object.entries(paragraphs).find(([, style]) => String(style?.name ?? "").trim().toLowerCase() === "toc heading")?.[0];
  const listed = headings.filter((heading) => !isContentsTitle(heading.title)).map(({ title, level }) => ({ title, level }));
  return [
    ...(titled
      ? [own
          ? { type: "paragraph", attrs: { styleId: own }, content: [{ type: "text", text: "Contents" }] }
          : { type: "paragraph", content: [{ type: "text", text: "Contents", marks: [{ type: "bold" }, { type: "textStyle", attrs: { fontSize: "16pt" } }] }] }]
      : []),
    { type: "paragraph", content: [{ type: "wordField", attrs: { native: wordTocField(listed, fieldId) } }] },
  ];
}

/** The caption number a field shows, changed to `number`: null when Word wrote it in a way that is not one plain number. */
export function renumberedField<T extends { xml?: unknown; text?: unknown }>(native: T, number: number): T | null {
  const old = String(native.text ?? "").trim();
  if (typeof native.xml !== "string" || !/^\d+$/u.test(old)) return null;
  const shown = [...native.xml.matchAll(/(<w:t(?:\s[^>]*)?>)\s*(\d+)\s*(<\/w:t>)/gu)];
  if (shown.length !== 1 || shown[0]![2] !== old) return null;
  return { ...native, text: String(number), xml: native.xml.replace(shown[0]![0], `${shown[0]![1]}${number}${shown[0]![3]}`) };
}

/** Whether a field code numbers captions of this label (`SEQ Figure \* ARABIC`). */
export function isSeqFor(instruction: unknown, label: string) {
  if (typeof instruction !== "string") return false;
  const [code, identifier] = instruction.trim().split(/\s+/u);
  return code?.toUpperCase() === "SEQ" && identifier?.toLowerCase() === label.toLowerCase();
}

/** The number the next caption of this label takes at `position`: one more than those before it. */
export function nextCaptionNumber(doc: ProseMirrorNode, position: number, label: WordCaptionLabel) {
  let count = 0;
  doc.nodesBetween(0, Math.min(position, doc.content.size), (node) => {
    if (node.type.name === "wordField" && isSeqFor((node.attrs.native as { instruction?: unknown } | null)?.instruction, label)) count += 1;
    return true;
  });
  return count + 1;
}

/** A table nearest above the cursor is captioned as a table; anything else as a figure. */
export function captionLabelAt(doc: ProseMirrorNode, position: number): WordCaptionLabel {
  const $position = doc.resolve(Math.min(position, doc.content.size));
  for (let depth = $position.depth; depth >= 0; depth -= 1)
    if ($position.node(depth).type.name === "table") return "Table";
  const index = $position.index(0);
  const before = index > 0 ? doc.child(index - 1) : undefined;
  return before?.type.name === "table" ? "Table" : "Figure";
}

/** In a Spectra document: one more than the captions of this label written before `position`. */
export function nextSpectraCaptionNumber(doc: ProseMirrorNode, position: number, label: WordCaptionLabel, captionStyleId?: string) {
  const numbered = new RegExp(String.raw`^${label}\s+\d`, "u");
  let count = 0;
  doc.nodesBetween(0, Math.min(position, doc.content.size), (node) => {
    if (node.type.name !== "paragraph") return true;
    const isCaption = node.attrs.blockStyle === "caption" || (captionStyleId !== undefined && node.attrs.styleId === captionStyleId);
    if (isCaption && numbered.test(node.textContent)) count += 1;
    return false;
  });
  return count + 1;
}

export type ListedHeading = { title: string; level: number; pos: number };

/** The headings a contents page at `from` lists, in order: those after it, as the title stands above. */
export function documentHeadings(doc: ProseMirrorNode, from = 0): ListedHeading[] {
  const headings: ListedHeading[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return !node.isTextblock;
    const title = node.textContent.replace(/\s+/gu, " ").trim();
    if (title && !isContentsTitle(title)) headings.push({ title, level: Number(node.attrs.level) || 1, pos });
    return false;
  });
  const after = headings.filter((heading) => heading.pos >= from);
  return after.length ? after : headings;
}
