"use client";

import { GhostLines } from "@/components/ui/skeleton";
import { Stepper } from "./artifact-embed-stepper";
import dynamic from "next/dynamic";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays } from "@/components/icons/glyph-icons";
import type { SpectraArtifactEmbed } from "../data/api";
import { codeAtPage, codePageLinked, embedSections, embedShown, sectionNoun, shownSections, type EmbedSection } from "../../../../shared/embed-sections";
import { normalizeCodeContent } from "../code/model";
import { LiveCodeRuntime } from "./live-code-runtime";
import { PublishedCodeRuntime } from "./published-code-runtime";
import { ViewOnlyCover } from "./view-only-cover";
import { isArtifactTypeKey } from "../artifacts/registry";
import { embedCapabilityEnabled } from "../capabilities";
import { ArtifactEmbedQuiz } from "./artifact-embed-quiz";
import { sheetCellEntries } from "../../../../shared/sheet-cells";
import { plainTextFromStored } from "../rich-content";
import { SpectraStoredText } from "./spectra-rich-content";
import { normalizePresentationContent } from "../presentation/model";
import { useWorkPreview, type PreviewSource } from "../artifacts/use-work-previews";

/*
 * The face of an embedded work: the part of the card that is the work itself,
 * usable where it sits. A deck steps through its slides, flashcards turn and
 * step, a quiz takes answers, a visualisation runs, and the rest show enough
 * of themselves to read without opening them. Every face sits on the card's
 * paper in the work's own tint (spectra-embeds.css); none draws a box of its
 * own inside the card.
 */

/* The slide canvas brings the deck's editing parts with it, so a conversation
   loads it only when a deck's face is first shown. */
const BoardView = dynamic(() => import("../whiteboard/board-view").then((module) => module.BoardView), { ssr: false });
const DocumentReader = dynamic(() => import("./embed-document-face"), { ssr: false, loading: () => <GhostLines count={3} className="p-4" /> });
const SlideCanvas = dynamic(
  () => import("./presentation-slide-canvas").then((module) => module.SlideCanvas),
  { ssr: false },
);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function records(value: unknown) {
  return Array.isArray(value) ? value.map(record) : [];
}

/* Rich fields (quiz prompts, option text, card faces) are stored as HTML or
   Markdown by their studios. A summary reads them as words through the shared
   model — never injected markup and never the raw tags. */
function textFrom(value: unknown, limit = 360): string {
  if (typeof value === "string")
    return (
      /<[a-z!/][^>]*>/i.test(value)
        ? plainTextFromStored(value).replace(/\s+/g, " ")
        : value
    ).slice(0, limit);
  if (Array.isArray(value))
    return value
      .map((entry) => textFrom(entry, limit))
      .filter(Boolean)
      .join(" · ")
      .slice(0, limit);
  if (value && typeof value === "object")
    return Object.values(value as Record<string, unknown>)
      .map((entry) => textFrom(entry, limit))
      .filter(Boolean)
      .join(" ")
      .slice(0, limit);
  return value === undefined || value === null
    ? ""
    : String(value).slice(0, limit);
}

export type WhiteboardPreviewNode = {
  id: string;
  label: string;
  /** Percent of the frame, from the node's place on the board. */
  left: number;
  top: number;
};

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * A board preview keeps the board's own arrangement: each node sits where it
 * sits on the board's current page, scaled into the frame, so a flow chart
 * still reads as one and two nodes side by side stay side by side.
 */
export function whiteboardPreviewNodes(
  content: Record<string, unknown>,
  limit: number,
): WhiteboardPreviewNode[] {
  const all = records(content.nodes).filter((node) => node.hidden !== true);
  const viewportPage = record(content.viewport).pageId;
  const page =
    typeof viewportPage === "string"
      ? viewportPage
      : records(content.pages)[0]?.id;
  const onPage =
    typeof page === "string" && all.some((node) => node.pageId === page)
      ? all.filter((node) => node.pageId === page)
      : all;
  const nodes = onPage.slice(0, limit);
  const placed = nodes.filter((node) => finite(node.x) && finite(node.y));
  const minX = Math.min(...placed.map((node) => node.x as number));
  const minY = Math.min(...placed.map((node) => node.y as number));
  const maxX = Math.max(...placed.map((node) => node.x as number));
  const maxY = Math.max(...placed.map((node) => node.y as number));
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  return nodes.map((node, index) => {
    const label = textFrom(node.content, 70) || String(node.type ?? "Node");
    const id = String(node.id ?? index);
    if (!finite(node.x) || !finite(node.y))
      return {
        id,
        label,
        left: 8 + ((index * 23) % 70),
        top: 10 + ((index * 31) % 68),
      };
    // 6–76% across and 8–72% down leaves room for the node's own box.
    const left = spanX > 0 ? 6 + ((node.x - minX) / spanX) * 70 : 40;
    const top = spanY > 0 ? 8 + ((node.y - minY) / spanY) * 64 : 40;
    return {
      id,
      label,
      left: Math.round(left * 10) / 10,
      top: Math.round(top * 10) / 10,
    };
  });
}

/**
 * A work's parts as this embed shows them: one at a time with a stepper, or
 * the ones chosen one after another. A work with a single part is just itself.
 */
function Parts({
  sections,
  step,
  noun,
  part,
}: {
  sections: readonly EmbedSection[];
  step: boolean;
  noun: string;
  /** `open` shows another part, where they are shown one at a time. */
  part: (section: EmbedSection | undefined, open?: (id: string) => void) => ReactNode;
}) {
  const [index, setIndex] = useState(0);
  if (!sections.length) return <>{part(undefined)}</>;
  if (step) {
    const at = Math.min(index, sections.length - 1);
    const section = sections[at]!;
    return (
      <div className="work-embed-stage">
        <div key={section.id} className="work-embed-turn">
          {part(section, (id) => {
            const found = sections.findIndex((entry) => entry.id === id);
            if (found >= 0) setIndex(found);
          })}
        </div>
        <Stepper index={at} count={sections.length} noun={noun} name={section.name} onStep={setIndex} />
      </div>
    );
  }
  return (
    <div className="work-embed-parts" data-many={sections.length > 12 || undefined}>
      {sections.map((section) => (
        <div key={section.id} className="work-embed-part">
          {part(section)}
        </div>
      ))}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="work-embed-fact">
      <span>{label}</span>
      <strong>{children}</strong>
    </div>
  );
}

const WHEN: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };

function when(value: unknown) {
  if (typeof value !== "number" && (typeof value !== "string" || !value)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleString(undefined, WHEN);
}

/**
 * A document whose words are kept outside its record (a long or imported
 * one) has no blocks in the embed's snapshot; it shows the opening the shelf
 * reads for its card instead.
 */
function DocumentReadFace({ work }: { work: PreviewSource }) {
  const ref = useRef<HTMLDivElement>(null);
  const preview = useWorkPreview(work, ref);
  // A table's corner belongs on a card; the embed reads on as words.
  const lines = preview?.kind === "text" ? preview.lines.filter((line): line is string => typeof line === "string") : [];
  const heading = preview?.kind === "text" ? preview.heading : undefined;
  return (
    <div ref={ref} className="work-embed-document">
      {preview === undefined ? <GhostLines count={3} className="py-2" /> : null}
      {preview !== undefined && !heading && !lines.length ? <p className="work-embed-empty">Nothing written yet</p> : null}
      {heading ? <h4>{heading}</h4> : null}
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  );
}

function DocumentFace({ content, compact, work, sectionId }: { content: Record<string, unknown>; compact: boolean; work: PreviewSource; sectionId?: string }) {
  // Words kept outside its record and not read here: the opening the shelf knows.
  if (!records(content.blocks).length && !content.tiptap) return <DocumentReadFace work={work} />;
  return (
    <div className="work-embed-document" data-section={sectionId ? "" : undefined}>
      <DocumentReader content={content} sectionId={sectionId} compact={compact} />
    </div>
  );
}

/* Turning a card and stepping through the deck read the work; they never
   change it, so an embedded deck can always be studied where it sits. */
function Flashcard({ card }: { card: Record<string, unknown> }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setRevealed((value) => !value)}
      className="work-embed-flashcard"
      data-side={revealed ? "back" : "front"}
      aria-label={revealed ? "Show the question" : "Show the answer"}
    >
      <span key={String(revealed)} className="work-embed-turn">
        <SpectraStoredText
          value={textFrom(revealed ? card.back : card.front, 600)}
          fallback="Empty card"
          className="work-embed-card-words"
        />
        {revealed && card.explanation ? (
          <small>
            <SpectraStoredText value={textFrom(card.explanation, 600)} inline />
          </small>
        ) : null}
      </span>
    </button>
  );
}

/** The deck's own slides, drawn by the same canvas the studio draws them with. */
function SlideFace({ content, slideId }: { content: Record<string, unknown>; slideId?: string }) {
  const deck = useMemo(() => normalizePresentationContent(content), [content]);
  const at = slideId ? records(content.slides).findIndex((slide, index) => (slide.id ? slide.id === slideId : `slide${index}` === slideId)) : 0;
  const slide = deck.slides.find((candidate) => candidate.id === slideId) ?? deck.slides[Math.max(0, at)];
  if (!slide) return <p className="work-embed-empty">No slides yet</p>;
  return (
    <div className="work-embed-slide">
      <SlideCanvas slide={slide} deck={deck} assets={[]} readOnly compact />
    </div>
  );
}

function SheetFace({ sheet, compact }: { sheet: Record<string, unknown> | undefined; compact: boolean }) {
  const entries = sheetCellEntries(sheet?.cells, compact ? 12 : 40);
  return (
    <div className="work-embed-sheet">
      <div className="work-embed-sheet-name">{String(sheet?.name ?? "Sheet 1")}</div>
      {entries.length ? (
        <div className="work-embed-sheet-grid">
          {entries.map(([address, value]) => (
            <div key={address}>
              <span>{address}</span>
              <strong>{textFrom(record(value).value ?? value, 40)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <p className="work-embed-empty">No cells filled yet</p>
      )}
    </div>
  );
}

/** A part as its work's list holds it: by its own id, or by its place. */
function partOf(list: unknown, prefix: string, section: EmbedSection | undefined) {
  const parts = records(list);
  return section ? parts.find((part, index) => (typeof part.id === "string" && part.id ? part.id : `${prefix}${index}`) === section.id) : parts[0];
}

function TimetableFace({ content, compact }: { content: Record<string, unknown>; compact: boolean }) {
  const events = records(content.events).slice(0, compact ? 3 : 8);
  if (!events.length) return <p className="work-embed-empty">No events in this view</p>;
  return (
    <ul className="work-embed-events">
      {events.map((event, index) => (
        <li key={String(event.id ?? index)}>
          <CalendarDays className="size-3.5" aria-hidden />
          <span>{textFrom(event.title) || "Event"}</span>
          <time>{when(event.start ?? event.startAt) ?? "Time not set"}</time>
        </li>
      ))}
    </ul>
  );
}

function TaskFace({ content }: { content: Record<string, unknown> }) {
  const status = String(content.status ?? "todo");
  return (
    <div className="work-embed-facts">
      <Fact label="Status">{status === "done" ? "Done" : status === "doing" ? "Under way" : "To do"}</Fact>
      <Fact label="Due">{when(content.dueAt) ?? "No due date"}</Fact>
    </div>
  );
}

function AgentFace({ content }: { content: Record<string, unknown> }) {
  const mission = record(content.mission);
  const purpose = textFrom(mission.objective ?? content.objective ?? content.purpose, 420);
  return (
    <div className="work-embed-document">
      <p>{purpose || "Its purpose is still being written."}</p>
      <div className="work-embed-facts">
        <Fact label="Skills">{records(content.skills).length}</Fact>
        <Fact label="Released">{String(content.releaseStatus ?? content.status ?? "draft") === "draft" ? "Not yet" : "Yes"}</Fact>
      </div>
    </div>
  );
}

/** The usable face of one embedded work. */
export function EmbedFace({ embed, content: given }: { embed: SpectraArtifactEmbed; content?: Record<string, unknown> }) {
  const source = embed.source;
  const type = source?.blueprintKey;
  const content = useMemo(() => given ?? record(source?.snapshot?.content), [given, source?.snapshot?.content]);
  const all = useMemo(() => embedSections(type ?? "", content), [type, content]);
  if (!type || !source || !isArtifactTypeKey(type)) return null;
  const compact = embed.mode === "compact";
  const shown = embedShown(embed.displayPreferences);
  const { sections, step } = shownSections(all, shown);
  const parts = (part: (section: EmbedSection | undefined, open?: (id: string) => void) => ReactNode) => (
    <Parts sections={sections} step={step} noun={sectionNoun(type)} part={part} />
  );
  switch (type) {
    case "document":
      return parts((section) => (
        <DocumentFace
          content={content}
          compact={compact}
          sectionId={section?.id}
          work={{ _id: source.artifactId, blueprintKey: "document", updatedAt: source.updatedAt ?? 0 }}
        />
      ));
    case "flashcard_deck":
      if (!records(content.cards).length) return <p className="work-embed-empty">No cards yet</p>;
      return parts((section) => <Flashcard card={record(partOf(content.cards, "c", section))} />);
    case "quiz":
      return <ArtifactEmbedQuiz embed={embed} shown={sections.length ? sections.map((section) => section.id) : undefined} step={step || !sections.length} />;
    case "planner_task":
      return <TaskFace content={content} />;
    case "presentation":
      return parts((section) => <SlideFace content={content} slideId={section?.id} />);
    case "sheets":
      return parts((section) => <SheetFace sheet={partOf(content.sheets, "sheet", section)} compact={compact} />);
    case "whiteboard":
      return parts((section) => <BoardView content={content} pageId={section?.id} artifactId={source.artifactId} />);
    case "timetable":
      return <TimetableFace content={content} compact={compact} />;
    case "agent":
      return <AgentFace content={content} />;
    case "code":
      return parts((section, open) => <CodeFace embed={embed} content={content} pageId={section?.id} onPage={open} />);
    default:
      return null;
  }
}

function CodeFace({ embed, content, pageId, onPage }: { embed: SpectraArtifactEmbed; content: Record<string, unknown>; pageId?: string; onPage?: (id: string) => void }) {
  const source = embed.source!;
  const allowInteraction = embedCapabilityEnabled("code", embed.effectiveInteraction ?? embed.interaction, "runtime.interact");
  const page = useMemo(() => (pageId ? codeAtPage(normalizeCodeContent(content), pageId) : content), [content, pageId]);
  const title = source.title ?? "Interactive visualisation";
  // A released build runs one page; a chosen page runs from the project itself.
  const runtime =
    embed.runtimeBuild && !pageId ? (
      <PublishedCodeRuntime
        title={title}
        build={embed.runtimeBuild}
        embedId={embed.embedId}
        compact={embed.mode === "compact"}
        resources={embed.runtimeResources}
        allowInteraction={allowInteraction}
        chromeless
      />
    ) : (
      <LiveCodeRuntime
        artifactId={source.artifactId}
        title={title}
        content={page}
        onLink={(href) => {
          const linked = codePageLinked(content, pageId, href);
          if (linked) onPage?.(linked);
        }}
        compact={embed.mode === "compact"}
        allowInteraction={allowInteraction}
        resources={embed.runtimeResources}
        chromeless
      />
    );
  // Controls that look live but do nothing here say so, and point to where they work.
  return allowInteraction ? runtime : <ViewOnlyCover workId={source.artifactId}>{runtime}</ViewOnlyCover>;
}
