"use client";

import { GhostLines } from "@/components/ui/skeleton";
import { Stepper } from "./artifact-embed-stepper";
import dynamic from "next/dynamic";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays } from "@/components/icons/glyph-icons";
import type { SpectraArtifactEmbed } from "../data/api";
import { codeAtPage, codePageLinked, embedSections, embedShown, embedSize, sectionNoun, shownSections, type EmbedSection } from "../../../../shared/embed-sections";
import { normalizeCodeContent } from "../code/model";
import { LiveCodeRuntime } from "./live-code-runtime";
import { PublishedCodeRuntime } from "./published-code-runtime";
import { ViewOnlyCover } from "./view-only-cover";
import { isArtifactTypeKey } from "../artifacts/identity";
import { embedCapabilityEnabled } from "../capabilities";
import { ArtifactEmbedQuiz } from "./artifact-embed-quiz";
import { plainTextFromStored } from "../rich-content";
import { SpectraStoredText } from "./spectra-rich-content";
import { normalizePresentationContent } from "../presentation/model";
import { Button } from "@/components/ui/button";
import { CODE_AVAILABLE, projectHref } from "../code/projects/available";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { runsHere, wordsOf } from "./code/code-home";
import { useWorkPreview, type PreviewSource } from "../artifacts/use-work-previews";
import { deckCards } from "./artifact-content-model";
import { useWorkAssets } from "./use-embed-content";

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
const FileFace = dynamic(() => import("./embed-file-face"), { ssr: false, loading: () => <GhostLines count={3} className="p-4" /> });
const SheetPart = dynamic(() => import("./embed-sheet-part"), { ssr: false, loading: () => <GhostLines count={3} className="p-4" /> });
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

/* Rich fields (quiz prompts, option text) are stored as HTML or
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

/**
 * A work's parts as this embed shows them: one at a time with a stepper, or
 * the ones chosen one after another. A work with a single part is just itself.
 */
function Parts({
  sections,
  step,
  noun,
  part,
  onPart,
}: {
  sections: readonly EmbedSection[];
  step: boolean;
  noun: string;
  /** `open` shows another part, where they are shown one at a time. */
  part: (section: EmbedSection | undefined, open?: (id: string) => void) => ReactNode;
  /** Another part came on show. */
  onPart?: (id: string) => void;
}) {
  const [index, turnTo] = useState(0);
  const setIndex = (next: number) => {
    turnTo(next);
    if (sections[next]) onPart?.(sections[next].id);
  };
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
      {heading && heading.trim() !== work.title?.trim() ? <h4>{heading}</h4> : null}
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
      <DocumentReader content={content} title={work.title} sectionId={sectionId} compact={compact} />
    </div>
  );
}

const CardFace = dynamic(() => import("./embed-card-face"), { ssr: false, loading: () => <GhostLines count={2} className="p-4" /> });

const PICTURED = new Set(["image", "video"]);

/** The deck's own slides, drawn by the same canvas the studio draws them with. */
function SlideFace({ content, slideId, artifactId }: { content: Record<string, unknown>; slideId?: string; artifactId: string }) {
  const deck = useMemo(() => normalizePresentationContent(content), [content]);
  const pictured = deck.slides.some((slide) => slide.objects.some((object) => PICTURED.has(object.type)) || Boolean(slide.background));
  const assets = useWorkAssets(pictured ? artifactId : null);
  const at = slideId ? records(content.slides).findIndex((slide, index) => (slide.id ? slide.id === slideId : `slide${index}` === slideId)) : 0;
  const slide = deck.slides.find((candidate) => candidate.id === slideId) ?? deck.slides[Math.max(0, at)];
  if (!slide) return <p className="work-embed-empty">No slides yet</p>;
  return (
    <div className="work-embed-slide">
      <SlideCanvas slide={slide} deck={deck} assets={assets} readOnly compact embeds="alive" />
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
export function EmbedFace({ embed, content: given, onPages, onPart, fill = false }: { embed: SpectraArtifactEmbed; content?: Record<string, unknown>; /** Its place gives it a height: a graph takes all of it. */ fill?: boolean; /** How many pages a file turned out to have. */ onPages?: (count: number) => void; /** Another of its parts was turned to. */ onPart?: (id: string) => void }) {
  const source = embed.source;
  const type = source?.blueprintKey;
  const content = useMemo(() => given ?? record(source?.snapshot?.content), [given, source?.snapshot?.content]);
  const all = useMemo(() => embedSections(type ?? "", content), [type, content]);
  if (!type || !source) return null;
  const compact = embed.mode === "compact";
  const shown = embedShown(embed.displayPreferences);
  const { height } = embedSize(embed.displayPreferences);
  if (type === "resource")
    return <FileFace work={{ _id: source.artifactId, blueprintKey: "resource", updatedAt: source.updatedAt ?? 0, title: source.title, nativeFormat: source.nativeFormat }} pages={shown.sections} onPages={onPages} />;
  if (!isArtifactTypeKey(type)) return null;
  const { sections, step } = shownSections(all, shown);
  const parts = (part: (section: EmbedSection | undefined, open?: (id: string) => void) => ReactNode) => (
    <Parts sections={sections} step={step} noun={sectionNoun(type)} part={part} onPart={onPart} />
  );
  switch (type) {
    case "document":
      return parts((section) => (
        <DocumentFace
          content={content}
          compact={compact}
          sectionId={section?.id}
          work={{ _id: source.artifactId, blueprintKey: "document", updatedAt: source.updatedAt ?? 0, title: source.title }}
        />
      ));
    case "flashcard_deck": {
      const cards = deckCards(content);
      if (!records(content.cards).length) return <p className="work-embed-empty">No cards yet</p>;
      const place = (section: EmbedSection | undefined) => (section ? Math.max(0, all.findIndex((entry) => entry.id === section.id)) : 0);
      return parts((section) => <CardFace card={cards[place(section)]!} />);
    }
    case "quiz":
      return <ArtifactEmbedQuiz embed={embed} shown={sections.length ? sections.map((section) => section.id) : undefined} step={step || !sections.length} />;
    case "planner_task":
      return <TaskFace content={content} />;
    case "presentation":
      return parts((section) => <SlideFace content={content} slideId={section?.id} artifactId={source.artifactId} />);
    case "sheets":
      if (shown.chart || shown.range) return <SheetPart content={content} chart={shown.chart} range={shown.range} tall={fill || Boolean(height)} />;
      return parts((section) => <SheetPart content={content} sheetId={section && String(partOf(content.sheets, "sheet", section)?.id ?? "")} />);
    case "whiteboard":
      return parts((section) => <BoardFace content={content} pageId={section?.id} artifactId={source.artifactId} mostHeight={height ?? (compact ? 380 : 640)} boxed={fill} />);
    case "timetable":
      return <TimetableFace content={content} compact={compact} />;
    case "agent":
      return <AgentFace content={content} />;
    case "code": {
      const project = normalizeCodeContent(content);
      if (project.project) return <FolderProjectFace artifactId={source.artifactId} computer={project.project.computer} />;
      // Nothing in it runs: what it says about itself, not its files.
      const words = runsHere(project) ? null : wordsOf(project);
      if (words) return <div className="work-embed-document"><SpectraStoredText value={words.source} className="work-embed-document-prose" /></div>;
      return parts((section, open) => <CodeFace embed={embed} content={content} pageId={section?.id} onPage={open} />);
    }
    default:
      return null;
  }
}

/** A board drawn whole: within the box a person gave it on another board, or up to a height of its own. */
function BoardFace({ boxed, mostHeight, ...board }: { content: Record<string, unknown>; pageId?: string; artifactId: string; mostHeight: number; boxed: boolean }) {
  const inside = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const box = boxed ? inside.current?.closest<HTMLElement>("[data-boxed] > .work-embed-face") : null;
    if (!box) return;
    const measure = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(box);
      const steps = box.querySelector<HTMLElement>(".work-embed-stepper")?.offsetHeight ?? 0;
      setRoom(Math.max(60, box.clientHeight - Number.parseFloat(paddingTop) - Number.parseFloat(paddingBottom) - steps));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [boxed]);
  return <div ref={inside}><BoardView {...board} mostHeight={room || mostHeight} /></div>;
}

/** A project in a folder isn't here to run: where it is, and the way to it. */
function FolderProjectFace({ artifactId, computer }: { artifactId: string; computer?: string }) {
  const router = useSpectraRouter();
  return (
    <div className="work-embed-folder">
      <span>{computer ? `In a folder on ${computer}` : "In a folder on your computer"}</span>
      {CODE_AVAILABLE ? <Button variant="secondary" size="sm" onClick={() => router.push(projectHref(artifactId))}>Open in Code</Button> : null}
    </div>
  );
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
