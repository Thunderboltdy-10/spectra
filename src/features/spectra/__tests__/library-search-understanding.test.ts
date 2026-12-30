import { describe, expect, it } from "vitest";
import { answerFromIndex, type IndexRow } from "../library-index/index-query";
import { boxWords, EMPTY_BOX, labelsOf, pauseBox, readBox, removeLabel, takeBack, typeInBox, type SearchBox } from "../library-index/search-box";
import { TYPE_WORDS } from "../library-index/search-words";
import { foldWords, saysWhat, understand, type SearchNames } from "../library-index/understand";

// A Tuesday.
const now = new Date(2026, 11, 29, 15, 0).getTime();
const day = (year: number, month: number, date: number) => new Date(year, month - 1, date).getTime();
const names: SearchNames = {
  spaces: [
    { nodeId: "phys", workspaceId: "w-phys", name: "IB Physics HL" },
    { nodeId: "bio", workspaceId: "w-bio", name: "Biología" },
    { nodeId: "maths-a", name: "Maths AA" },
    { nodeId: "maths-b", name: "Maths AI" },
  ],
  works: [
    { id: "u1", name: "Biology test", artifactIds: ["a-cells"] },
    { id: "u2", name: "Personal statement", artifactIds: ["a-ps"] },
  ],
};
const read = (text: string) => understand(text, { now, names });
const labels = (text: string) => read(text).parts.map((part) => part.label);
const span = (text: string) => {
  const part = read(text).parts.find((entry) => entry.kind === "when");
  return part?.kind === "when" ? [part.from, part.to] : null;
};

describe("What a search says", () => {
  it("reads a space, a kind and days together, and leaves nothing over", () => {
    const all = read("physics slides last week");
    expect(saysWhat(all.parts)).toBe("IB Physics HL, Slides, Last week");
    expect(all.words).toBe("");
    expect(all.narrow).toEqual({ literal: "physics slides last week", spaceIds: ["phys"], workspaceIds: ["w-phys"], types: ["slides"], spans: [{ from: day(2026, 12, 21), to: day(2026, 12, 28) }] });
  });

  it("searches the rest as words, without the small words that led up to a label", () => {
    expect(read("momentum slides from last week")).toMatchObject({ words: "momentum" });
    expect(read("my pdfs in physics about waves").words).toBe("about waves");
    expect(read("the causes of the war")).toMatchObject({ parts: [], words: "the causes of the war", narrow: null });
  });

  it("names a space by a word of its name, all of them when several share it, and a work by how it begins", () => {
    expect(labels("physics")).toEqual(["IB Physics HL"]);
    expect(read("maths").parts[0]).toMatchObject({ label: "Maths", nodeIds: ["maths-a", "maths-b"] });
    expect(labels("biologia")).toEqual(["Biología"]);
    expect(labels("biology test")).toEqual(["Biology test"]);
    expect(read("personal").narrow).toEqual({ literal: "personal", artifactIds: ["a-ps"] });
    // Half a word, or two letters of a name, is still a word being typed.
    expect(labels("phys")).toEqual([]);
    expect(labels("hl")).toEqual([]);
  });

  it.each([
    ["today", day(2026, 12, 29), day(2026, 12, 30)],
    ["yesterday", day(2026, 12, 28), day(2026, 12, 29)],
    ["this week", day(2026, 12, 28), day(2027, 1, 4)],
    ["last month", day(2026, 11, 1), day(2026, 12, 1)],
    ["last year", day(2025, 1, 1), day(2026, 1, 1)],
    ["May", day(2026, 5, 1), day(2026, 6, 1)],
    ["May 2025", day(2025, 5, 1), day(2025, 6, 1)],
    ["last december", day(2025, 12, 1), day(2026, 1, 1)],
    ["12 May", day(2026, 5, 12), day(2026, 5, 13)],
    ["May 12th", day(2026, 5, 12), day(2026, 5, 13)],
    ["31 December", day(2025, 12, 31), day(2026, 1, 1)],
    ["monday", day(2026, 12, 28), day(2026, 12, 29)],
    ["last tuesday", day(2026, 12, 22), day(2026, 12, 23)],
    ["3 days ago", day(2026, 12, 26), day(2026, 12, 27)],
    ["last 7 days", day(2026, 12, 23), day(2026, 12, 30)],
  ])("knows the days of %s", (text, from, to) => {
    expect(span(text)).toEqual([from, to]);
  });

  it("doesn't make up a day that never was", () => {
    expect(span("31 February")).not.toEqual([day(2026, 3, 3), day(2026, 3, 4)]);
  });

  it.each([
    ["presentaciones de la semana pasada", ["Slides", "Last week"]],
    ["les diapos de mai", ["Slides", "May"]],
    ["karteikarten von gestern", ["Flashcards", "Yesterday"]],
    ["fogli di calcolo del mese scorso", ["Spreadsheets", "Last month"]],
    ["cartões de memória de ontem", ["Flashcards", "Yesterday"]],
    ["documenten van vorige week", ["Documents", "Last week"]],
    ["targetes de la setmana passada", ["Flashcards", "Last week"]],
    ["pdf il y a 3 jours", ["PDFs", "3 days ago"]],
    ["pdf hace 2 semanas", ["PDFs", "2 weeks ago"]],
    ["pdf vor 2 wochen", ["PDFs", "2 weeks ago"]],
    ["quiz 3 giorni fa", ["Quizzes", "3 days ago"]],
    ["tableau blanc 12 février 2026", ["Whiteboards", "12 February"]],
    ["märz", ["March"]],
  ])("reads %s", (text, said) => {
    expect(labels(text)).toEqual(said);
    expect(read(text).words).toBe("");
  });

  it("keeps its word lists the way typed words are compared", () => {
    for (const word of TYPE_WORDS.keys()) expect(foldWords(word)).toBe(word);
  });

  it("stays quick over a full Library's names", () => {
    const many: SearchNames = {
      spaces: Array.from({ length: 60 }, (_, at) => ({ nodeId: `s${at}`, name: `Space number ${at}` })),
      works: Array.from({ length: 200 }, (_, at) => ({ id: `u${at}`, name: `Work on topic ${at}`, artifactIds: [] })),
    };
    understand("warm up", { now, names: many });
    const started = performance.now();
    for (let at = 0; at < 50; at++) understand("physics slides about waves from last week", { now, names: many });
    expect((performance.now() - started) / 50).toBeLessThan(16);
  });
});

const row = (nodeId: string, patch: Partial<IndexRow> = {}): IndexRow => ({
  nodeId, parentId: null, kind: "work", name: nodeId, orderKey: nodeId, pinned: false, isContainer: false,
  createdAt: 0, updatedAt: 0, activityAt: now, ...patch,
});
const rows = new Map(
  [
    row("phys", { kind: "workspace", name: "IB Physics HL", isContainer: true }),
    row("unit", { kind: "folder", name: "Unit 1", parentId: "phys", isContainer: true }),
    row("waves", { parentId: "unit", name: "Waves", typeKey: "presentation", activityAt: day(2026, 12, 23) }),
    row("optics", { parentId: "unit", name: "Optics.pptx", typeKey: "resource", activityAt: day(2026, 12, 22) }),
    row("forces", { parentId: "phys", name: "Forces", typeKey: "presentation", activityAt: day(2026, 12, 2) }),
    row("sheet", { parentId: "phys", name: "Formula sheet", typeKey: "document", activityAt: day(2026, 12, 23), source: { updatedAt: 0, available: true, owned: true, shared: false, nativeFormat: "docx" } }),
    row("cells", { name: "Cells", typeKey: "quiz", sourceId: "a-cells", activityAt: day(2026, 5, 4) }),
    row("prep", { name: "Quiz prep", typeKey: "document", activityAt: day(2026, 6, 4) }),
    row("may", { name: "May exams", typeKey: "document", activityAt: day(2026, 9, 4) }),
    row("chat", { kind: "thread", name: "Waves help", activityAt: day(2026, 12, 23) }),
    row("todo", { name: "Read chapter 4", typeKey: "planner_task" }),
    row("calculo", { name: "Cálculo", typeKey: "document" }),
  ].map((entry) => [entry.nodeId, entry]),
);
const found = (text: string, extra: { hiddenTypes?: string[]; scopeNodeId?: string } = {}) => {
  const { words, narrow } = read(text);
  return answerFromIndex(rows, { kind: "search", term: words, narrow, ...extra }).map((entry) => entry.nodeId);
};

describe("What such a search finds", () => {
  it("finds the kind, in the space, from those days", () => {
    expect(found("physics slides last week")).toEqual(["waves", "optics"]);
    expect(found("physics slides")).toEqual(["waves", "optics", "forces"]);
    expect(found("waves slides last week")).toEqual(["waves"]);
    expect(found("word docs in physics")).toEqual(["sheet"]);
    expect(found("biology test")).toEqual(["cells"]);
  });

  it("still finds what is simply called that", () => {
    expect(found("quiz prep")).toEqual(["prep"]);
    expect(found("quiz")).toEqual(["cells", "prep"]);
    expect(found("may")).toEqual(["may", "cells"]);
    expect(found("physics")[0]).toBe("phys");
  });

  it("shows a kind that is kept out of sight once it is asked for, and chats only by name", () => {
    expect(found("read chapter", { hiddenTypes: ["planner_task"] })).toEqual([]);
    expect(found("tasks", { hiddenTypes: ["planner_task"] })).toEqual(["todo"]);
    expect(found("last week")).not.toContain("chat");
    expect(found("chats")).toEqual(["chat"]);
  });

  it("stays inside the place it is asked in, and minds no accents", () => {
    expect(found("quiz", { scopeNodeId: "phys" })).toEqual([]);
    expect(found("calculo")).toEqual(["calculo"]);
  });
});

describe("The box", () => {
  const reading = { now, names };
  const type = (text: string, from: SearchBox = EMPTY_BOX) => [...text].reduce((box, letter) => typeInBox(box, box.text + letter, reading), from);
  const said = (box: SearchBox) => labelsOf(box, readBox(box, reading).parts).map((label) => label.label);

  it("turns a phrase into a label once a space follows it", () => {
    expect(said(type("physics"))).toEqual([]);
    const box = type("physics slides last week wav");
    expect(said(box)).toEqual(["IB Physics HL", "Slides", "Last week"]);
    expect(box.text).toBe("wav");
    expect(boxWords(box)).toBe("physics slides last week wav");
  });

  it("makes one label of a month and the year typed after it", () => {
    expect(said(type("May 2025 "))).toEqual(["May 2025"]);
  });

  it("takes the word up again when typing goes on after a pause", () => {
    const paused = pauseBox(type("May"), reading);
    expect(said(paused)).toEqual(["May"]);
    const on = type("be", paused);
    expect(said(on)).toEqual([]);
    expect(on.text).toBe("Maybe");
    // A space after the pause finishes it all the same.
    expect(type(" notes", paused)).toMatchObject({ settled: ["May"], text: "notes" });
  });

  it("gives the words back, and leaves them words", () => {
    const back = takeBack(type("quiz "));
    expect(back).toMatchObject({ settled: [], text: "quiz" });
    expect(pauseBox(back, reading).settled).toEqual([]);
    expect(readBox(back, reading)).toMatchObject({ words: "quiz", narrow: null });
  });

  it("drops one label and keeps the rest", () => {
    const box = removeLabel(type("physics slides wav"), 0);
    expect(said(box)).toEqual(["Slides"]);
    expect(box.text).toBe("wav");
    expect(removeLabel(type("quiz "), 0)).toBe(EMPTY_BOX);
  });

  it("reads a whole search pasted in", () => {
    // The small word before a label goes with it.
    expect(type("slides of today ")).toMatchObject({ settled: ["slides", "today"], text: "" });
    expect(typeInBox(EMPTY_BOX, "plan physics slides yesterday", reading)).toMatchObject({ settled: ["physics", "slides"], text: "plan yesterday" });
  });
});
