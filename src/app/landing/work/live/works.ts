import { sequentialIdFactory } from "@/features/spectra/ai/harness/authoring/shared";
import { whiteboardFromSpec } from "@/features/spectra/ai/harness/authoring/whiteboard";
import type { WhiteboardContent } from "@/features/spectra/whiteboard/model";
import type { ActorIdentity } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact, SpectraBlueprintKey } from "@/features/spectra/data/api";
import { HENRY, HENRY_AI, MAYA, dayAt } from "../../world/story";
import type { Subject } from "../film/subjects";
import type { Edit } from "./reel";

/*
 * What the assignment holds, in the formats Spectra itself keeps works in, so
 * each opens in its own editor; and what people and Spectra do to them.
 */

export type WorkKey = "draft" | "board" | "sheet" | "brief" | "source" | "notes";
export type Works = Record<WorkKey, SpectraArtifact>;

const GRANTS = ["read", "modify", "share", "delete", "use", "comment"] as SpectraArtifact["capabilities"];

const block = (id: string, type: string, text: string, attrs?: Record<string, unknown>) => ({ id, type, text, ...(attrs ? { attrs } : {}) });
const page = (heading: string, lines: string[]) => ({ blocks: [block("title", "heading", heading, { level: 1 }), ...lines.map((line, index) => block(`p${index}`, "paragraph", line))] });

/* ---- The draft ---------------------------------------------------------- */

const draftOf = ({ draft }: Subject, opening = draft.opening, point = draft.point, own = draft.own[0]) => ({
  blocks: [block("d-title", "heading", draft.heading, { level: 1 }), block("d-opening", "paragraph", opening), block("d-point", "paragraph", point), block("d-own", "paragraph", own)],
});
const clearer = ({ draft }: Subject) => draft.opening.replace(draft.clearer[0], draft.clearer[1]);

/* ---- The whiteboard ----------------------------------------------------- */

const BOX = { width: 210, height: 104 };
/** The room the board needs to show everything on it, wide and on a phone. */
export const BOARD_ROOM = { wide: { x: -30, y: -30, width: 1020, height: 440 }, narrow: { x: -24, y: -24, width: 508, height: 640 } };
/** On a phone the board is two boxes wide and goes down. */
const TALL = { boxes: [[0, 0], [250, 0], [250, 170], [0, 340], [250, 340]], note: { from: [10, 500], to: [10, 170] } } as const;

function boardOf(subject: Subject, narrow: boolean) {
  const { links, had } = subject.board;
  const boxes = narrow ? subject.board.boxes.map((box, index) => ({ ...box, x: TALL.boxes[index]![0], y: TALL.boxes[index]![1] })) : subject.board.boxes;
  const note = narrow ? { ...subject.board.note, ...TALL.note } : subject.board.note;
  const laid = whiteboardFromSpec(
    {
      nodes: [...boxes.slice(0, had).map(({ key, text, color }) => ({ key, text, color })), { key: "note", text: note.was, type: "note", color: "gold" }, ...boxes.slice(had).map(({ key, text, color }) => ({ key, text, color }))],
      edges: links.map(([from, to, label]) => ({ from, to, ...(label ? { label } : {}) })),
      layout: "flow-right",
    },
    sequentialIdFactory(),
  ) as WhiteboardContent;
  const order = [...boxes.slice(0, had), null, ...boxes.slice(had)];
  const nodes = laid.nodes.map((node, index) => {
    const box = order[index];
    return box ? { ...node, x: box.x, y: box.y, ...BOX } : { ...node, x: note.from[0], y: note.from[1], width: 190, height: 104 };
  });
  const whole = { ...laid, nodes, zOrder: [] as string[] };
  const here = new Set(nodes.slice(0, had + 1).map((node) => node.id));
  const start = { ...whole, nodes: nodes.slice(0, had + 1), edges: laid.edges.filter((edge) => here.has(edge.from) && here.has(edge.to)) };
  // The friend takes the note to what it is about, and writes on it.
  const noted = {
    ...start,
    nodes: start.nodes.map((node, index) => (index === had ? { ...node, x: note.to[0], y: note.to[1], content: { ...(node.content as object), text: note.says } } : node)),
  };
  return { start, whole, noted };
}

/* ---- The spreadsheet ---------------------------------------------------- */

type SheetCell = { value?: unknown; formula?: string; format?: Record<string, unknown> };
const cellOf = (value: string | number): SheetCell => (typeof value === "string" && value.startsWith("=") ? { formula: value } : { value });

function sheetOf({ sheet }: Subject, narrow: boolean) {
  const cells: Record<string, SheetCell> = {};
  sheet.head.forEach((title, column) => (cells[`${"ABC"[column]}1`] = { value: title, format: { bold: true } }));
  sheet.rows.forEach((row, index) => row.forEach((value, column) => value !== null && (cells[`${"ABC"[column]}${index + 2}`] = cellOf(value))));
  const book = (more: Record<string, SheetCell>, charts: unknown[]) => ({
    workbook: { calculationMode: "automatic", locale: "en-GB" },
    sheets: [{ id: "sheet-1", name: sheet.tab, cells: { ...cells, ...more }, tables: [], charts, columnWidths: narrow ? { 0: 118, 1: 118, 2: 140 } : { 0: 150, 1: 150, 2: 176 } }],
    activeSheetId: "sheet-1",
  });
  const written = Object.fromEntries(sheet.writes.map(([cell, value]) => [cell, cellOf(value)]));
  const chart = { id: "chart-1", type: sheet.chart.type, sourceRange: sheet.chart.range, title: sheet.chart.title, showLegend: false, position: narrow ? { x: 14, y: 318, width: 368, height: 232 } : { x: 548, y: 28, width: 400, height: 262 } };
  return { start: book({}, []), written: book(written, []), whole: book(written, [chart]) };
}

/* ---- All of it ---------------------------------------------------------- */

export type Story = {
  works: Works;
  /** The edits of each work: who makes them, and in which part of the scene. */
  takes: { draft: Take[]; board: Take[]; sheet: Take[] };
};
export type Take = Edit & { during: [from: number, to: number] };

export function storyOf(subject: Subject, narrow: boolean): Story {
  const made = (key: WorkKey, blueprintKey: SpectraBlueprintKey, title: string, content: unknown, hoursAgo: number): SpectraArtifact => {
    const updatedAt = dayAt(0, 20) - hoursAgo * 3_600_000;
    return {
      _id: `${subject.id}-${key}`,
      blueprintKey,
      title,
      content,
      tags: [],
      status: "active",
      createdAt: updatedAt - 86_400_000,
      updatedAt,
      placements: [],
      placementStatus: "inbox",
      ownership: "owned",
      accessLevel: "modify",
      capabilities: GRANTS,
    } as SpectraArtifact;
  };
  const { draft, source, notes, sheet, board } = subject;
  const pages = { start: draftOf(subject), opened: draftOf(subject, clearer(subject)), whole: draftOf(subject, clearer(subject), draft.point + draft.adds), own: draftOf(subject, draft.opening, draft.point, draft.own[0] + draft.own[1]) };
  const boards = boardOf(subject, narrow);
  const sheets = sheetOf(subject, narrow);
  const take = (actor: ActorIdentity, seed: string, from: unknown, to: unknown, during: Take["during"]): Take => ({ actor, seed: `${subject.id}-${seed}`, from, to, during });
  return {
    works: {
      draft: made("draft", "document", draft.title, pages.start, 1),
      board: made("board", "whiteboard", board.title, boards.start, 5),
      sheet: made("sheet", "sheets", sheet.title, sheets.start, 26),
      brief: made("brief", "document", "Instructions", page(subject.work, [subject.task, ...subject.criteria]), 96),
      source: made("source", "document", source.title, page(source.title, source.lines), 50),
      notes: made("notes", "document", notes.title, page(notes.title, notes.lines), 74),
    },
    takes: {
      draft: [take(HENRY_AI, "opening", pages.start, pages.opened, [0, 0.3]), take(HENRY_AI, "point", pages.opened, pages.whole, [0.34, 1]), take(HENRY, "own", pages.start, pages.own, [0.28, 0.86])],
      board: [take(HENRY_AI, "boxes", boards.start, boards.whole, [0, 1]), take(MAYA, "note", boards.start, boards.noted, [0.22, 0.8])],
      sheet: [take(HENRY_AI, "cells", sheets.start, sheets.written, [0, 0.86]), take(HENRY_AI, "chart", sheets.written, sheets.whole, [0.88, 1])],
    },
  };
}

/** The draft as it is once everybody has written in it. */
export const finishedDraft = (subject: Subject) => [clearer(subject), subject.draft.point + subject.draft.adds, subject.draft.own.join("")];
