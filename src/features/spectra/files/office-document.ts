import { quizQuestions, documentJsonFromContent } from "../components/artifact-studio";
import { quizSettingsFromContent, type QuizQuestion } from "../components/artifact-content-model";
import { stackedEmbedIds } from "../editor/reference-stack";
import type { DocxDrawnPicture } from "../lenses/docx-adapter";
import type { DocumentJsonNode } from "../lenses/document-projection";
import { isEquationLatexSupported } from "../lenses/equation-interchange";
import { rightAnswers } from "../quiz/right-answers";
import { richContentFromStored } from "../rich-content/adapters";
import { richContentToProseMirror } from "../rich-content/prosemirror";
import { officePieces, type OfficeCell, type OfficePiece, type OfficeTable } from "./office-embeds";
import { lonePictures, officePicture, readPicture, stillPicture, type OfficePicture } from "./office-pictures";
import type { LonePart } from "./paper";
import { visualKey, withPictures } from "./paper-embed";
import type { LoadedWork } from "./paper-load";
import { jumbled, letterOf } from "./paper-quiz";

/*
 * A document as Word is given it: every embed already the table, graph, text
 * or picture it becomes, every picture read, every link one that opens from
 * outside. The Word writer (lenses/docx-adapter.ts) then only writes.
 */

type Node = DocumentJsonNode;
const EMU = 9_525;
const DEEPEST = 3;
/** A tall picture stops short of a page, so it never runs off one. */
const MOST_HEIGHT = 850;

export type WordParts = { json: Node; pictures: Map<string, DocxDrawnPicture> };

const words = (text: string, marks?: Node["marks"]): Node => ({ type: "text", text, ...(marks ? { marks } : {}) });
const paragraph = (...content: Node[]): Node => ({ type: "paragraph", content });

function tableNode({ rows, widths, lines }: OfficeTable): Node {
  const cell = ({ text, bold, italic, color, fill, align, rowSpan, colSpan }: OfficeCell): Node => ({
    type: "tableCell",
    attrs: { ...(fill ? { background: fill } : {}), ...(rowSpan ? { rowspan: rowSpan } : {}), ...(colSpan ? { colspan: colSpan } : {}) },
    content: [{
      type: "paragraph",
      ...(align ? { attrs: { textAlign: align } } : {}),
      content: text ? [words(text, [...(bold ? [{ type: "bold" }] : []), ...(italic ? [{ type: "italic" }] : []), ...(color ? [{ type: "textStyle", attrs: { color } }] : [])])] : [],
    }],
  });
  const made = rows.map((row) => ({ type: "tableRow", content: row.map(cell) }));
  // The columns keep their shares of the page: the first row says them.
  let column = 0;
  for (const own of made[0]?.content ?? []) {
    const span = Number(own.attrs?.colspan) || 1;
    own.attrs = { ...own.attrs, colwidth: widths.slice(column, column + span) };
    column += span;
  }
  // eslint-disable-next-line spectra/no-raw-hex-in-styles -- written into the Word file, which has no tokens
  return { type: "table", attrs: { lines: lines ? "grid" : "none", ...(lines ? { lineColor: "#D9D9D9" } : {}) }, content: made };
}

const outside = (href: string) => {
  // A link inside Spectra opens there from the file too.
  if (/^\/(?!\/)/.test(href)) return new URL(href, window.location.origin).href;
  return href;
};

/** Makes a work's document ready for a file of words: `nodes` are its blocks. */
export async function wordParts(work: LoadedWork, nodes: readonly Node[], program = "Word"): Promise<WordParts> {
  const pictures = new Map<string, DocxDrawnPicture>();
  const sizes = new Map<string, OfficePicture>();
  const lone = new Map<string, LonePart>();
  const reading = new Map<string, () => Promise<OfficePicture | null>>();
  const pieces = new Map<string, OfficePiece[]>();

  // First what has to be read or drawn, all through the document and the documents embedded in it.
  const look = (node: Node, depth: number, inCell: boolean): void => {
    const attrs = node.attrs ?? {};
    if (node.type === "spectraReference")
      for (const id of stackedEmbedIds(attrs)) {
        const made = depth >= DEEPEST ? [{ kind: "picture" as const }] : inCell ? [{ kind: "picture" as const }] : pieces.get(id) ?? officePieces(work.embeds.get(id), work.stills, work.notes);
        if (!inCell) pieces.set(id, made);
        for (const piece of made) {
          if (piece.kind === "picture") lone.set(`embed:${id}`, { key: `embed:${id}`, embedId: id });
          if (piece.kind === "blocks") (piece.blocks as Node[]).forEach((block) => look(block, depth + 1, inCell));
        }
      }
    if (program === "Word" && (node.type === "equation" || node.type === "inlineEquation") && !attrs.ommlXml && !isEquationLatexSupported(String(attrs.latex ?? ""))) {
      const latex = String(attrs.latex ?? ""), block = node.type === "equation";
      lone.set(`latex:${block}:${latex}`, { key: `latex:${block}:${latex}`, latex, block });
    }
    if (node.type === "image") {
      const address = pictureAddress(node);
      if (address) reading.set(address, () => (address.startsWith("data:") ? fetch(address).then((response) => response.blob()).then(officePicture).catch(() => null) : readPicture(address)));
    }
    if (node.type === "visual") {
      const html = String(attrs.html ?? ""), still = work.stills.get(visualKey(html));
      if (still && "svg" in still) reading.set(visualKey(html), () => stillPicture(still, still.plain ? html : undefined).catch(() => null));
    }
    node.content?.forEach((child) => look(child, depth, inCell || node.type === "tableCell" || node.type === "tableHeader"));
  };
  nodes.forEach((node) => look(node, 0, false));

  const drawn = await lonePictures(work, [...lone.values()]);
  for (const [key, made] of drawn) made.forEach((picture, index) => keep(`${key}#${index}`, picture));
  const wanted = [...reading];
  for (let at = 0; at < wanted.length; at += 6)
    await Promise.all(wanted.slice(at, at + 6).map(async ([key, read]) => { const picture = await read(); if (picture) keep(key, picture); }));
  function keep(key: string, picture: OfficePicture) {
    pictures.set(key, { bytes: picture.bytes, ...(picture.svg ? { svg: picture.svg } : {}) });
    sizes.set(key, picture);
  }

  /** A made picture in its place, at the size it is shown and never taller than a page. */
  const image = (key: string, alt: string, more: Record<string, unknown> = {}): Node | null => {
    const size = sizes.get(key);
    if (!size) return null;
    const scale = Math.min(1, MOST_HEIGHT / size.height);
    return { type: "image", attrs: { assetId: key, alt, widthEmu: Math.max(1, Math.round(size.width * scale * EMU)), heightEmu: Math.max(1, Math.round(size.height * scale * EMU)), ...more } };
  };

  const embed = (id: string, depth: number, inCell: boolean): Node[] => {
    const ready = work.embeds.get(id), title = ready?.embed.source?.title ?? "Embed";
    const all = () => { const found: Node[] = []; for (let index = 0; sizes.has(`embed:${id}#${index}`); index += 1) found.push(image(`embed:${id}#${index}`, title)!); return found; };
    const made = inCell || depth >= DEEPEST ? [{ kind: "picture" as const }] : pieces.get(id) ?? [];
    return made.flatMap((piece): Node[] => {
      switch (piece.kind) {
        case "table": return [tableNode(piece), paragraph()];
        case "chart": return [{ type: "chart", attrs: { data: piece.chart, ...chartSize(piece.width, piece.height) } }];
        case "blocks": return (piece.blocks as Node[]).flatMap((block) => change(block, depth + 1, inCell));
        case "code": return [{ type: "codeBlock", attrs: { language: piece.language }, content: piece.source ? [words(piece.source)] : [] }];
        case "missing":
          work.notes.say(`“${piece.title}” is named, not shown. ${piece.why}`);
          return [paragraph(words(piece.title, [{ type: "bold" }]), words(` ${piece.why}`))];
        case "picture": {
          const found = all();
          if (found.length) {
            work.notes.add("an embed", "embeds", `[a picture|pictures] in the file, as ${program} has nothing like [it|them]`, id);
            return found;
          }
          work.notes.say(`“${title}” is named, not shown, as it couldn't be drawn.`);
          return [paragraph(words(title, [{ type: "bold" }]))];
        }
      }
    });
  };

  const change = (node: Node, depth: number, inCell: boolean): Node[] => {
    const attrs = node.attrs ?? {};
    if (node.type === "spectraReference") return stackedEmbedIds(attrs).flatMap((id) => embed(id, depth, inCell));
    if (node.type === "equation" || node.type === "inlineEquation") {
      const block = node.type === "equation", key = `latex:${block}:${String(attrs.latex ?? "")}`;
      if (!lone.has(key)) return [node];
      const picture = image(`${key}#0`, String(attrs.latex ?? ""), block ? { textAlign: "center" } : {});
      if (!picture) return [node];
      work.notes.add("an equation", "equations", "[a picture|pictures], as Word can't set [it|them]", key);
      return [picture];
    }
    if (node.type === "image") {
      const address = pictureAddress(node), size = address ? sizes.get(address) : undefined;
      if (address && size) {
        const sized = Number(attrs.widthEmu) > 0 || Number(attrs.widthPercent) > 0;
        return [{ ...node, attrs: { ...attrs, src: undefined, assetId: address, ...(sized ? {} : { widthEmu: size.width * EMU }) } }];
      }
      work.notes.add("a picture", "pictures", "left out, as it couldn't be read", address ?? undefined);
      const alt = String(attrs.alt ?? "").trim();
      return alt ? [inCell ? words(alt) : paragraph(words(alt, [{ type: "italic" }]))] : [];
    }
    if (node.type === "visual" && inCell) {
      const picture = image(visualKey(String(attrs.html ?? "")), String(attrs.title ?? ""));
      return picture ? [picture] : [paragraph(words(String(attrs.title || "Visual")))];
    }
    const marks = node.marks?.map((mark) => (mark.type === "link" && typeof mark.attrs?.href === "string" ? { ...mark, attrs: { ...mark.attrs, href: outside(mark.attrs.href) } } : mark));
    const cell = inCell || node.type === "tableCell" || node.type === "tableHeader";
    return [{ ...node, ...(marks ? { marks } : {}), ...(node.content ? { content: node.content.flatMap((child) => change(child, depth, cell)) } : {}) }];
  };
  return { json: { type: "doc", content: nodes.flatMap((node) => change(node, 0, false)) }, pictures };
}

function pictureAddress(node: Node): string | null {
  const src = String(node.attrs?.src ?? "");
  if (src.startsWith("data:")) return src;
  return String(withPictures(node as never as { type: string; attrs?: Record<string, unknown> }).attrs?.src ?? "") || null;
}

/** Across the text at most, in the shape it has. */
function chartSize(width: number, height: number) {
  const scale = Math.min(1, 600 / width);
  return { widthEmu: Math.round(width * scale * EMU), heightEmu: Math.round(height * scale * EMU) };
}

export const documentNodes = (work: LoadedWork): Node[] => ((documentJsonFromContent(work.content, work.title) as unknown as Node).content ?? []);

/* -------------------------------------------------------------------- quiz */

const stored = (value: string | undefined): Node[] => (value?.trim() ? (((richContentToProseMirror(richContentFromStored(value), {}) as unknown as Node).content ?? [])) : []);
/** Stored words with something before them, in one line where they are one. */
const lead = (before: Node[], value: string | undefined): Node[] => {
  const [first, ...rest] = stored(value);
  return first?.type === "paragraph" ? [paragraph(...before, ...(first.content ?? [])), ...rest] : [paragraph(...before), ...(first ? [first, ...rest] : [])];
};

/** A quiz as a paper to sit: the questions with room to answer, the answers on a page of their own. */
export function quizNodes(work: LoadedWork): Node[] {
  const questions = quizQuestions(work.content);
  const bold = [{ type: "bold" }];
  const options = (question: QuizQuestion) => (question.type === "true_false" && !question.options.length ? ["True", "False"] : question.type === "ordering" ? jumbled(question.options, question.id) : question.options);
  const matches = (question: QuizQuestion) => question.matchingChoices ?? jumbled((question.matchingPairs ?? []).flatMap((pair) => (pair.right ? [pair.right] : [])), question.id);
  const line = paragraph(words("_".repeat(60)));
  let section: string | undefined;
  const nodes: Node[] = [{ type: "heading", attrs: { level: 1 }, content: [words(work.title)] }, ...stored(quizSettingsFromContent(work.content).instructions)];
  questions.forEach((question, index) => {
    if (question.section && question.section !== section) nodes.push({ type: "heading", attrs: { level: 2 }, content: [words((section = question.section))] });
    const points = question.points ?? 1;
    nodes.push(...lead([words(`${index + 1}. `, bold)], question.prompt));
    if (question.media?.mediaType.startsWith("image/")) nodes.push({ type: "image", attrs: { assetId: question.media.assetId, alt: question.media.altText || question.media.name } });
    if (question.type === "matching") {
      const right = matches(question);
      const rows = Math.max(question.matchingPairs?.length ?? 0, right.length);
      nodes.push({ type: "table", attrs: { lines: "none" }, content: Array.from({ length: rows }, (_, row) => ({ type: "tableRow", content: [
        { type: "tableCell", content: question.matchingPairs?.[row] ? lead([words("____  ")], question.matchingPairs[row]!.left) : [paragraph()] },
        { type: "tableCell", content: right[row] ? lead([words(`${letterOf(row)}  `, bold)], right[row]) : [paragraph()] },
      ] })) });
    } else if (question.type === "short_answer" || question.type === "numeric" || question.type === "fill_blank") nodes.push(line);
    else if (question.type === "long_response") nodes.push(...Array.from({ length: 7 }, () => line));
    else options(question).forEach((option, at) => nodes.push(...lead([words(question.type === "ordering" ? "____  " : question.type === "select_all" ? `☐ ${letterOf(at)}  ` : `${letterOf(at)}  `, question.type === "ordering" ? undefined : bold)], option)));
    nodes.push(paragraph(words(points === 1 ? "1 point" : `${points} points`, [{ type: "italic" }])));
  });
  nodes.push({ type: "pageBreak" }, { type: "heading", attrs: { level: 1 }, content: [words("Answers")] });
  questions.forEach((question, index) => {
    const number = words(`${index + 1}. `, bold), shown = options(question);
    if (question.type === "matching") {
      const right = matches(question);
      nodes.push(paragraph(number, words((question.matchingPairs ?? []).map((_, at) => `${at + 1} ${letterOf(Math.max(0, right.indexOf(question.matchingPairs![at]!.right ?? "")))}`).join(", "))));
    } else {
      const answers = rightAnswers(question);
      if (!answers.length) nodes.push(paragraph(number));
      answers.forEach((answer, at) => {
        const letter = question.type === "ordering" ? `${at + 1}  ` : shown.includes(answer) ? `${letterOf(shown.indexOf(answer))}  ` : "";
        nodes.push(...lead([...(at ? [] : [number]), ...(letter ? [words(letter, bold)] : [])], answer));
      });
      if (question.type === "numeric" && question.numericTolerance) nodes.push(paragraph(words(`Within ${question.numericTolerance}`)));
    }
    if (question.type === "long_response") nodes.push(...stored(question.rubric));
    nodes.push(...stored(question.explanation));
  });
  return nodes;
}
