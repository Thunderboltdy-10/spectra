"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { documentSections, embedSections, type EmbedSection } from "../../../../shared/embed-sections";
import { EmbedFace } from "../components/artifact-embed-faces";
import { deckCards, quizQuestions } from "../components/artifact-studio";
import { SlideCanvas } from "../components/presentation-slide-canvas";
import { SpectraRichContent } from "../components/spectra-rich-content";
import { normalizeCodeContent } from "../code/model";
import { documentContentToProseMirrorJson } from "../lenses/document-projection";
import { normalizePresentationContent } from "../presentation/model";
import { richContentFromProseMirror } from "../rich-content/prosemirror";
import { normalizeSheetsContent, parseRange, sheetsCalculation, type SheetsContent } from "../sheets/model";
import { stackedEmbedIds } from "../editor/reference-stack";
import { BoardView } from "../whiteboard/board-view";
import type { ReadyEmbed, ReadyEmbeds } from "./embed-loads";
import type { ExportNotes } from "./export-notes";
import { PaperCard } from "./paper-cards";
import { PaperQuestion } from "./paper-quiz";
import { PaperCells, PaperChart } from "./paper-sheet";
import { PaperEmbedSlot } from "./paper-stage";
import { sheetTracks } from "./sheet-pages";
import { stillSource, type Still } from "./stills";

/*
 * Embeds where a work is drawn for paper: the thing itself, whole, in the
 * faces it has on screen, without its bar, its stepper or its menu.
 */

/** A still by what it is of: a document's visual by its HTML, a code embed's page by embed and page. */
export type Stills = ReadonlyMap<string, Still | { failed: string }>;
export const visualKey = (html: string) => `visual:${html}`;
export const codeKey = (embedId: string, pageId?: string) => `code:${embedId}:${pageId ?? ""}`;

export type PaperGiven = { embeds: ReadyEmbeds; stills: Stills; notes: ExportNotes };
export const PaperGivenContext = createContext<PaperGiven | null>(null);

type Json = Record<string, unknown>;
type Node = { type: string; attrs?: Json; content?: Node[]; text?: string };
const DEEPEST = 3;
/** Rows of an embedded sheet with no part chosen: about a page of them. The rest is named under it. */
const SHEET_ROWS = 40;

const assetAddress = (assetId: string) => `/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`;

/** A picture in a document is named by its asset: drawn, it needs the address it is read from. */
export function withPictures<T extends Node>(node: T): T {
  if (node.type === "image" && typeof node.attrs?.assetId === "string" && node.attrs.assetId && !String(node.attrs.src ?? "").startsWith("data:"))
    return { ...node, attrs: { ...node.attrs, src: assetAddress(node.attrs.assetId) } };
  return node.content ? { ...node, content: node.content.map(withPictures) } : node;
}

/** The blocks of an embedded document this embed shows, in order. */
export function embedBlocks(ready: ReadyEmbed, sections: readonly EmbedSection[] = ready.part.sections): Node[] {
  const doc = documentContentToProseMirrorJson(ready.content) as unknown as Node;
  const blocks = doc.content ?? [];
  if (!sections.length) return blocks;
  const found = documentSections(blocks);
  return sections.flatMap((section) => {
    const at = found.find((candidate) => candidate.id === section.id);
    return at ? blocks.slice(at.from, at.to) : [];
  });
}

const holds = (node: Node, type: string): boolean => node.type === type || Boolean(node.content?.some((child) => holds(child, type)));

/** Embeds inside a callout or a list stand after it, as the block that holds them can't. */
function lifted(node: Node): Node[] {
  if (node.type === "spectraReference" || node.type === "visual" || !node.content || !(holds(node, "spectraReference") || holds(node, "visual"))) return [node];
  const out: Node[] = [];
  const without = (at: Node): Node => ({ ...at, content: at.content?.flatMap((child) => {
    if (child.type === "spectraReference" || child.type === "visual") { out.push(child); return []; }
    return [without(child)];
  }) });
  return [without(node), ...out];
}

function DocumentBlocks({ blocks, depth }: { blocks: Node[]; depth: number }) {
  const runs: Array<Node | Node[]> = [];
  for (const node of blocks.flatMap(lifted)) {
    if (node.type === "spectraReference" || node.type === "visual") runs.push(node);
    else if (Array.isArray(runs.at(-1))) (runs.at(-1) as Node[]).push(node);
    else runs.push([node]);
  }
  return (
    <div className="work-embed-document" data-section="">
      {runs.map((run, index) =>
        Array.isArray(run) ? <SpectraRichContent key={index} ast={richContentFromProseMirror({ type: "doc", content: run.map(withPictures) })} className="work-embed-document-prose" />
        : run.type === "visual" ? <PaperVisual key={index} html={String(run.attrs?.html ?? "")} title={String(run.attrs?.title ?? "")} />
        : stackedEmbedIds(run.attrs ?? {}).map((id) => <PaperEmbed key={id} embedId={id} depth={depth + 1} />))}
    </div>
  );
}

function StillPicture({ still, title }: { still: Still; title: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a drawing made here, held as data
  return <img className="paper-still" src={stillSource(still)} alt={title} width={still.width} height={still.height} />;
}

export function PaperVisual({ html, title }: { html: string; title: string }) {
  const still = useContext(PaperGivenContext)?.stills.get(visualKey(html));
  if (still && "svg" in still) return <StillPicture still={still} title={title || "Visual"} />;
  return <p className="paper-missing"><strong>{title || "Visual"}</strong> {still?.failed ?? "It couldn't be drawn."}</p>;
}

function sheetOf(book: SheetsContent, ready: ReadyEmbed, section?: EmbedSection) {
  const named = ready.part.range?.includes("!") ? ready.part.range.slice(0, ready.part.range.lastIndexOf("!")).replace(/^'|'$/g, "").replaceAll("''", "'") : undefined;
  return book.sheets.find((sheet) => (named ? sheet.name === named : section ? sheet.id === section.id : sheet.id === book.activeSheetId && !sheet.hidden))
    ?? book.sheets.find((sheet) => !sheet.hidden) ?? book.sheets[0];
}

/** What of a sheet an embed shows: one graph, a range, or the sheet from its first cell. */
export function embeddedSheet(ready: ReadyEmbed, section?: EmbedSection) {
  const book = normalizeSheetsContent(ready.content);
  const calculated = sheetsCalculation(book);
  const wanted = ready.part.chart;
  if (wanted) {
    for (const sheet of book.sheets) {
      const chart = sheet.charts.find((candidate) => candidate.id === wanted) ?? sheet.charts.find((candidate) => candidate.title === wanted);
      if (chart) return { book, calculated, sheet, chart };
    }
  }
  const sheet = sheetOf(book, ready, section);
  if (!sheet) return null;
  const range = ready.part.range ? parseRange(ready.part.range.slice(ready.part.range.lastIndexOf("!") + 1).replaceAll("$", "")) : null;
  const tracks = sheetTracks(sheet, calculated, range);
  const rows = range ? tracks.rows : tracks.rows.slice(0, SHEET_ROWS);
  return { book, calculated, sheet, tracks, rows, left: tracks.rows.length - rows.length, ranged: Boolean(range) };
}

function SheetPart({ ready, section, room, tall, notes }: { ready: ReadyEmbed; section?: EmbedSection; room: number; tall?: number; notes?: ExportNotes }) {
  const shown = useMemo(() => embeddedSheet(ready, section), [ready, section]);
  if (!shown) return <p className="paper-empty">Nothing in this sheet yet</p>;
  if ("chart" in shown && shown.chart) {
    const { width, height } = shown.chart.position;
    const across = tall ? room : Math.min(room, ready.part.width ?? width);
    return <PaperChart {...shown} chart={shown.chart} style={{ width: across, height: tall ?? ready.part.height ?? (across * height) / width }} />;
  }
  const { tracks, rows, left, ranged, ...given } = shown as Exclude<typeof shown, { chart: unknown }> & { tracks: NonNullable<ReturnType<typeof sheetTracks>>; rows: number[]; left: number; ranged: boolean };
  if (!rows.length) return <p className="paper-empty">Nothing in this sheet yet</p>;
  const wide = tracks.columns.reduce((total, column) => total + tracks.width(column), 0);
  if (left > 0) notes?.say(`${ready.embed.source?.title ?? "An embedded sheet"} shows its first ${rows.length} rows; the other ${left.toLocaleString("en")} are in the sheet itself.`);
  return <PaperCells {...given} tracks={tracks} page={{ rows, columns: tracks.columns, headRows: [], headColumns: [] }} scale={Math.min(1, room / Math.max(1, wide))} charts={!ranged} />;
}

/** Draws what's inside at the width it has, smaller when it would be taller than its place. */
function Fitted({ box, children }: { box: { width: number; height: number }; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const element = inner.current;
    if (!element) return;
    const measure = () => {
      const tall = element.offsetHeight;
      setScale((now) => {
        const next = tall > box.height ? Math.max(0.2, box.height / tall) : 1;
        return Math.abs(next - now) < 0.01 ? now : next;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box.height, box.width]);
  return (
    <div className="paper-fitted" style={{ width: "100%", height: "100%" }}>
      <div ref={inner} style={{ width: box.width, transform: `scale(${scale})`, transformOrigin: "50% 0", marginInline: "auto" }}>{children}</div>
    </div>
  );
}

function Parts({ sections, part }: { sections: readonly EmbedSection[]; part: (section?: EmbedSection) => ReactNode }) {
  if (sections.length < 2) return <>{part(sections[0])}</>;
  return <div className="work-embed-parts">{sections.map((section) => <div key={section.id} className="work-embed-part">{part(section)}</div>)}</div>;
}

const NOUN: Record<string, string> = { flashcard_deck: "cards", quiz: "questions", presentation: "slides", sheets: "sheets", whiteboard: "pages", code: "pages" };

function EmbedBody({ ready, room, tall, depth, notes }: { ready: ReadyEmbed; room: number; tall?: number; depth: number; notes?: ExportNotes }) {
  const { embed, content, part, assets } = ready;
  const stills = useContext(PaperGivenContext)?.stills;
  const source = embed.source!;
  const deck = useMemo(() => (source.blueprintKey === "presentation" ? normalizePresentationContent(content) : null), [content, source.blueprintKey]);
  const blocks = useMemo(() => (source.blueprintKey === "document" ? embedBlocks(ready) : []), [ready, source.blueprintKey]);
  const all = useMemo(() => embedSections(source.blueprintKey, content), [content, source.blueprintKey]);
  // Parts without an id of their own are known by their place.
  const partOf = <T extends { id: string }>(list: readonly T[], section?: EmbedSection) => (section ? list.find((item) => item.id === section.id) ?? list[all.findIndex((entry) => entry.id === section.id)] : list[0]);
  switch (source.blueprintKey) {
    case "document":
      return blocks.length ? <DocumentBlocks blocks={blocks} depth={depth} /> : <p className="paper-empty">Nothing written yet</p>;
    case "presentation":
      return <Parts sections={part.sections} part={(section) => {
        const slide = partOf(deck!.slides, section);
        return slide ? <div className="work-embed-slide"><SlideCanvas slide={slide} deck={deck!} assets={assets} readOnly compact /></div> : <p className="paper-empty">No slides yet</p>;
      }} />;
    case "flashcard_deck": {
      const cards = deckCards(content);
      return <Parts sections={part.sections} part={(section) => { const card = partOf(cards, section); return card ? <PaperCard card={card} /> : <p className="paper-empty">No cards yet</p>; }} />;
    }
    case "quiz": {
      const questions = quizQuestions(content);
      return <Parts sections={part.sections} part={(section) => { const question = partOf(questions, section); return question ? <PaperQuestion question={question} number={questions.indexOf(question) + 1} /> : <p className="paper-empty">No questions yet</p>; }} />;
    }
    case "sheets":
      return <Parts sections={part.range || part.chart ? [] : part.sections} part={(section) => <SheetPart ready={ready} section={section} room={room} tall={tall} notes={notes} />} />;
    case "whiteboard":
      return <Parts sections={part.sections} part={(section) => <BoardView content={content} pageId={section?.id} artifactId={source.artifactId} mostHeight={760} />} />;
    case "code":
      return <Parts sections={part.sections} part={(section) => {
        const still = stills?.get(codeKey(embed.embedId, section?.id));
        if (still && "svg" in still) return <StillPicture still={still} title={source.title ?? "Visual"} />;
        if (still?.failed) notes?.say(`${source.title ?? "A visual"} is shown as its code, as it couldn't be drawn: ${still.failed}`);
        const code = normalizeCodeContent(content);
        const file = code.files.find((candidate) => candidate.id === (section?.id ?? code.entryFileId)) ?? code.files[0];
        return file ? <SpectraRichContent ast={richContentFromProseMirror({ type: "doc", content: [{ type: "codeBlock", attrs: { language: file.language }, content: [{ type: "text", text: file.source }] }] })} className="work-embed-document-prose" /> : <p className="paper-empty">Nothing in it yet</p>;
      }} />;
    case "resource": {
      const drawn = (part.sections.length ? part.sections : [undefined]).flatMap((section) => {
        const still = stills?.get(codeKey(embed.embedId, section?.id));
        return still && "svg" in still ? [{ id: section?.id ?? "", name: section?.name ?? "", still }] : [];
      });
      if (drawn.length) return <Parts sections={drawn} part={(section) => <StillPicture still={(section as (typeof drawn)[number]).still} title={source.title ?? "File"} />} />;
      notes?.add("an embedded file", "embedded files", "named, not shown", embed.embedId);
      return <p className="paper-missing"><strong>{source.title ?? "File"}</strong></p>;
    }
    default:
      return <EmbedFace embed={embed} content={content} />;
  }
}

/** One embed on paper. `box` is the place it has on a slide or a board. */
export function PaperEmbed({ embedId, box, depth = 0 }: { embedId: string; box?: { width: number; height: number }; depth?: number }) {
  const given = useContext(PaperGivenContext);
  const ready = given?.embeds.get(embedId);
  const type = ready?.embed.source?.blueprintKey;
  const room = Math.min(box?.width ?? 600, ready?.part.width ?? Infinity);
  const inside = !ready || ready.missing || depth >= DEEPEST ? null : <EmbedBody ready={ready} room={room} tall={box?.height} depth={depth} notes={given?.notes} />;
  if (!inside) {
    const name = ready?.embed.source?.title;
    if (depth >= DEEPEST) given?.notes.add("an embed", "embeds", "named, not shown, as it lies too deep inside others", embedId);
    else if (name && ready?.missing) given?.notes.say(`“${name}” is named, not shown. ${ready.missing}`);
    else given?.notes.add("an embed", "embeds", "named, not shown, as it couldn't be read", embedId);
    return <p className="paper-missing" data-paper-embed=""><strong>{ready?.embed.source?.title ?? "Embed"}</strong> {ready?.missing ?? (ready ? "" : "It couldn't be read.")}</p>;
  }
  if (ready!.part.stepped > 1) given?.notes.say(`${ready!.embed.source?.title ?? "An embed"} shows the first of its ${ready!.part.stepped} ${NOUN[type ?? ""] ?? "parts"}. To have more on the page, choose them in the embed's menu.`);
  const figure = (
    <figure className="work-embed paper-embed" data-paper-embed="" data-work-card={type} data-mode="expanded" data-show="all" style={ready!.part.width && !box ? { width: ready!.part.width, marginInline: "auto" } : undefined}>
      <div className="work-embed-face work-card-face">{inside}</div>
    </figure>
  );
  return box ? <Fitted box={box}>{figure}</Fitted> : figure;
}

/** Everything drawn inside knows it is on paper, and what has been read for it. */
export function PaperStage({ given, children }: { given: PaperGiven; children: ReactNode }) {
  return (
    <PaperGivenContext.Provider value={given}>
      <PaperEmbedSlot.Provider value={(embedId, box) => <PaperEmbed embedId={embedId} box={box} />}>{children}</PaperEmbedSlot.Provider>
    </PaperGivenContext.Provider>
  );
}
