"use client";

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import type { JSONContent } from "@tiptap/react";
import { quizSettingsFromContent } from "../components/artifact-content-model";
import { deckCards, documentJsonFromContent, quizQuestions } from "../components/artifact-studio";
import { SlideCanvas } from "../components/presentation-slide-canvas";
import { loadHighlighter } from "../components/spectra-rich-content";
import { normalizeCodeContent } from "../code/model";
import type { SpectraArtifact, SpectraArtifactAsset } from "../data/api";
import { normalizePresentationContent } from "../presentation/model";
import { normalizeSheetsContent, sheetsCalculation } from "../sheets/model";
import { BoardView } from "../whiteboard/board-view";
import { normalizeWhiteboardContent } from "../whiteboard/model";
import type { ReadyEmbeds } from "./embed-loads";
import type { ExportNotes } from "./export-notes";
import { PaperCards } from "./paper-cards";
import { cutSheets, flowPages, type PaperPage } from "./paper-cut";
import { DocumentPaper, documentPaper, sheetSize, type DocumentPaperReady } from "./paper-document";
import { PaperEmbed, PaperStage, codeKey, type Stills } from "./paper-embed";
import { makeLight } from "./paper-light";
import { PaperQuiz } from "./paper-quiz";
import { SheetPaperPage } from "./paper-sheet";
import { PaperSource } from "./paper-source";
import { holdPictures } from "./pictures";
import { planSheet, sheetTracks } from "./sheet-pages";
import { stillSource } from "./stills";

/*
 * Every type of work as pages of paper: the real components, drawn out of
 * sight and cut where a page ends. A PDF, a print and a picture are all made
 * from these pages, so none of them can look like something else.
 */

export type PaperWork = {
  kind: string;
  title: string;
  artifactId: string;
  content: unknown;
  assets: SpectraArtifactAsset[];
  /** The works its graphs take their numbers from. */
  linked: SpectraArtifact[];
  embeds: ReadyEmbeds;
  stills: Stills;
  notes: ExportNotes;
};

export type { PaperPage };
/** What a run of pages is handed to, in order. A long sheet comes a few pages at a time, and says how many came before and how many there are. */
export type TakePages = (pages: PaperPage[], run?: { before: number; total: number }) => Promise<void> | void;

export const A4 = { width: 794, height: 1123, margin: 57 };
/** How long fonts and pictures may take before a page is taken as it is. */
const SETTLE_MS = 12_000;
const SLIDE_WIDTH = 1_000;
/** A board is drawn at its own size up to this; a larger one is drawn smaller, still sharp enough to read. */
const BOARD_MOST = 4_000;
const SHEET_PAGES_AT_ONCE = 8;
/** The words of an A4 page are this wide. */
const EMBED_WIDTH = 620;

const within = (work: Promise<unknown>) => Promise.race([work, new Promise((resolve) => window.setTimeout(resolve, SETTLE_MS))]);
/** The next frame, or soon after where the window is hidden and has none. */
const frame = () => new Promise<void>((resolve) => {
  const done = () => { window.clearTimeout(timer); resolve(); };
  const timer = window.setTimeout(done, 60);
  requestAnimationFrame(done);
});

const QUIET_MS = 140;
/** Waits until nothing in an element changes any more: equations, colours in code and graphs come a moment late. */
const quiet = (element: HTMLElement) => within(new Promise<void>((resolve) => {
  const done = () => { observer.disconnect(); resolve(); };
  let timer = window.setTimeout(done, QUIET_MS);
  const observer = new MutationObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(done, QUIET_MS); });
  observer.observe(element, { childList: true, subtree: true, attributes: true, characterData: true });
}));

type Stage = { drawing: HTMLElement; pages: HTMLElement; draw: (what: ReactNode) => Promise<void> };

/** A place out of sight to draw in, light as paper is, put away when `run` is done. */
async function onStage(work: PaperWork, run: (stage: Stage) => Promise<void>): Promise<void> {
  const host = document.createElement("div");
  host.className = "spectra-paper";
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  makeLight(host);
  const drawing = document.createElement("div");
  drawing.className = "paper-drawing";
  const pages = document.createElement("div");
  pages.className = "paper-pages";
  host.append(drawing, pages);
  document.body.append(host);
  const root = createRoot(drawing);
  await loadHighlighter().catch(() => undefined);
  const held: string[] = [];

  /** Draws, and waits until nothing in it moves any more. */
  const draw = async (what: ReactNode) => {
    flushSync(() => root.render(<PaperStage given={{ embeds: work.embeds, stills: work.stills, notes: work.notes }}>{what}</PaperStage>));
    await frame();
    await quiet(drawing);
    held.push(...(await holdPictures(drawing, work.notes)));
    await within(document.fonts?.ready ?? Promise.resolve());
    await frame();
  };

  try {
    await run({ drawing, pages, draw });
  } finally {
    // A print can go on reading its own copy; the pictures it shows are let go a little later.
    window.setTimeout(() => held.forEach((url) => URL.revokeObjectURL(url)), 60_000);
    root.unmount();
    host.remove();
  }
}

/** One thing drawn by itself: an embed, in its place's size where it has one, or an equation. */
export type LonePart = { key: string; box?: { width: number; height: number } } & ({ embedId: string } | { latex: string; block: boolean });

/** Parts of a work one by one, for a format that takes them as pictures. An embed that shows several parts gives each as one. */
export async function withLoneParts(work: PaperWork, parts: readonly LonePart[], take: (key: string, pages: PaperPage[]) => Promise<void> | void): Promise<void> {
  if (!parts.length) return;
  const { renderToString } = await import("katex");
  await onStage(work, async ({ drawing, draw }) => {
    await draw(parts.map((part) => ("latex" in part ? (
      <div key={part.key} data-lone={part.key} className="paper-page paper-lone-equation" style={{ width: "max-content", padding: "1px 0" }} dangerouslySetInnerHTML={{ __html: renderToString(part.latex, { displayMode: part.block, throwOnError: false, output: "html" }) }} />
    ) : (
      <div key={part.key} data-lone={part.key} className="paper-page paper-embed-alone" style={part.box ? { ...part.box, background: "none" } : { width: EMBED_WIDTH }}>
        <PaperEmbed embedId={part.embedId} box={part.box} />
      </div>
    ))));
    for (const lone of drawing.querySelectorAll<HTMLElement>("[data-lone]")) {
      const { box, ...part } = parts.find(({ key }) => key === lone.dataset.lone)!;
      const several = box ? [] : [...lone.querySelectorAll<HTMLElement>(".work-embed-part")].filter((one) => !one.parentElement?.closest(".work-embed-part"));
      const drawn = several.length ? several : [box || "latex" in part ? lone : lone.querySelector<HTMLElement>("[data-paper-embed]") ?? lone];
      await take(part.key, drawn.map((element) => {
        const { width, height } = element.getBoundingClientRect();
        return { element, width, height };
      }));
    }
  });
}

export async function withPaper(work: PaperWork, take: TakePages): Promise<void> {
  await onStage(work, async ({ drawing, pages, draw }) => {
    switch (work.kind) {
      case "document": {
        const paper = documentPaper(work.content);
        const { width, height } = sheetSize(paper.geometry);
        const json = documentJsonFromContent(work.content, work.title) as JSONContent;
        let ready: DocumentPaperReady | null = null;
        await draw(<DocumentPaper content={work.content} json={json} scope="paper" onReady={(made) => { ready = made; }} />);
        if (!ready) throw new Error("The document couldn't be laid out.");
        const settle = (ready as DocumentPaperReady).settle;
        numberNotes(drawing);
        settle();
        fitTall(drawing, height, paper.geometry.top / 15, paper.geometry.bottom / 15);
        let count = 1;
        flushSync(() => { count = settle(); });
        await frame();
        const studio = drawing.querySelector<HTMLElement>(".spectra-document-studio");
        if (studio) await take(cutSheets(studio, pages, count, width, height));
        return;
      }
      case "presentation": {
        const deck = normalizePresentationContent(work.content);
        const height = deck.settings?.aspectRatio === "4:3" ? 750 : 562.5;
        if (!deck.slides.length) throw new Error("This deck has no slides yet.");
        await draw(deck.slides.map((slide) => (
          <div key={slide.id} className="paper-page paper-slide" data-paper-page="" style={{ width: SLIDE_WIDTH, height }}>
            <SlideCanvas slide={slide} deck={deck} assets={work.assets} artifacts={work.linked} readOnly compact showSlideNumber />
          </div>
        )));
        await take(drawnPages(drawing));
        return;
      }
      case "sheets": {
        const book = normalizeSheetsContent(work.content);
        const calculated = sheetsCalculation(book);
        const all = book.sheets.filter((sheet) => !sheet.hidden).flatMap((sheet) => {
          const tracks = sheetTracks(sheet, calculated);
          const plan = planSheet(sheet, tracks);
          return plan.pages.map((page, index) => ({ sheet, tracks, plan, page, number: index + 1 }));
        });
        for (let at = 0; at < all.length; at += SHEET_PAGES_AT_ONCE) {
          await draw(all.slice(at, at + SHEET_PAGES_AT_ONCE).map(({ sheet, tracks, plan, page, number }) => (
            <SheetPaperPage key={`${sheet.id}:${number}`} book={book} sheet={sheet} calculated={calculated} tracks={tracks} plan={plan} page={page} number={number} total={plan.pages.length} />
          )));
          await take(drawnPages(drawing), { before: at, total: all.length });
        }
        return;
      }
      case "whiteboard": {
        const board = normalizeWhiteboardContent(work.content);
        const filled = board.pages.filter((page) => board.nodes.some((node) => node.pageId === page.id && !node.hidden));
        const shown = filled.length ? filled : board.pages.slice(0, 1);
        const wide = (pageId: string) => {
          const nodes = board.nodes.filter((node) => node.pageId === pageId && !node.hidden);
          if (!nodes.length) return A4.width;
          return Math.min(BOARD_MOST, Math.max(480, Math.max(...nodes.map((node) => node.x + node.width)) - Math.min(...nodes.map((node) => node.x)) + 96));
        };
        await draw(shown.map((page) => (
          <div key={page.id} className="paper-page paper-board" data-paper-page="" style={{ width: Math.ceil(wide(page.id)) }}>
            <BoardView content={work.content} pageId={page.id} artifactId={work.artifactId} />
          </div>
        )));
        await take(drawnPages(drawing));
        return;
      }
      case "flashcard_deck":
      case "quiz": {
        await draw(
          <div className="paper-list" data-paper-list="" data-work-card={work.kind} style={{ width: A4.width - A4.margin * 2 }}>
            {work.kind === "quiz" ? <PaperQuiz title={work.title} instructions={quizSettingsFromContent(work.content).instructions} questions={quizQuestions(work.content)} /> : <PaperCards title={work.title} cards={deckCards(work.content)} />}
          </div>,
        );
        await take(flowPages(drawing.querySelector<HTMLElement>("[data-paper-list]")!, pages, A4));
        return;
      }
      case "code": {
        const still = work.stills.get(codeKey("self"));
        if (still && "svg" in still) {
          await draw(
            <div className="paper-page" data-paper-page="" style={{ width: still.width, height: still.height }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a drawing made here, held as data */}
              <img className="paper-still" src={stillSource(still)} alt={work.title} width={still.width} height={still.height} />
            </div>,
          );
          await take(drawnPages(drawing));
          return;
        }
        if (still?.failed) work.notes.say(`It is shown as its code, as its page couldn't be drawn: ${still.failed}`);
        const highlight = await loadHighlighter();
        await draw(<div className="paper-list" data-paper-list="" style={{ width: A4.width - A4.margin * 2 }}><PaperSource title={work.title} files={normalizeCodeContent(work.content).files} highlight={highlight} /></div>);
        await take(flowPages(drawing.querySelector<HTMLElement>("[data-paper-list]")!, pages, A4));
        return;
      }
      default:
        throw new Error("This type can't be drawn on paper yet.");
    }
  });
}

/** Each note's number written in its place, so it is the same on whichever page it lands. */
function numberNotes(drawing: HTMLElement) {
  const roman = (count: number) => [[10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]].reduce((made, [value, letters]) => { while (count >= (value as number)) { made += letters; count -= value as number; } return made; }, "");
  drawing.querySelectorAll(".spectra-note-footnote .spectra-note-marker").forEach((marker, index) => { marker.textContent = String(index + 1); });
  drawing.querySelectorAll(".spectra-note-endnote .spectra-note-marker").forEach((marker, index) => { marker.textContent = roman(index + 1); });
}

/** Pages drawn as pages already: measured, so each has the size it really has. */
function drawnPages(drawing: HTMLElement): PaperPage[] {
  return [...drawing.querySelectorAll<HTMLElement>("[data-paper-page]")].map((element) => {
    const { width, height } = element.getBoundingClientRect();
    return { element, width, height };
  });
}

/**
 * An embed taller than a sheet can't go over whole, so it is opened between
 * its own parts: a part that would lie across the end of a sheet starts on the
 * next one.
 */
function fitTall(drawing: HTMLElement, sheet: number, top: number, bottom: number) {
  const surface = drawing.querySelector<HTMLElement>(".ProseMirror");
  if (!surface) return;
  const origin = surface.getBoundingClientRect().top;
  const usable = sheet - top - bottom;
  for (const embed of surface.querySelectorAll<HTMLElement>("[data-paper-embed]")) {
    if (embed.parentElement?.closest("[data-paper-embed]") || embed.getBoundingClientRect().height <= usable) continue;
    const open = (parts: HTMLElement[]) => {
      for (const part of parts) {
        const box = part.getBoundingClientRect();
        const from = box.top - origin, to = box.bottom - origin;
        const end = (Math.floor(from / sheet) + 1) * sheet - bottom;
        if (to <= end + 0.5) continue;
        const inside = [...part.children].filter((child): child is HTMLElement => child instanceof HTMLElement && getComputedStyle(child).position !== "absolute");
        if (box.height > usable && inside.length > 1) { open(inside); continue; }
        if (from <= end - sheet + bottom + top + 0.5) { if (inside.length > 1) open(inside); continue; }
        const own = parseFloat(getComputedStyle(part).marginTop) || 0;
        part.style.marginTop = `${own + end + bottom + top - from}px`;
      }
    };
    const body = embed.querySelector<HTMLElement>(".work-embed-face") ?? embed;
    open([...body.children].filter((child): child is HTMLElement => child instanceof HTMLElement));
  }
}
