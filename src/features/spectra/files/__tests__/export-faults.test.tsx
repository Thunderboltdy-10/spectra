// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { strFromU8, unzipSync } from "fflate";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * What exports used to lose, one test each, read from the set every format is
 * tried with (files/__fixtures__/export-set.ts). How the pages look is for the
 * export lab (/dev/exports): jsdom lays nothing out.
 */

const still = { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="180"><path d="M0 0h9"/></svg>`, width: 300, height: 180 };
vi.mock("../stills", async (original) => ({ ...(await original<object>()), stillOfVisual: async () => still, stillOfCode: async () => still }));
vi.mock("../office-pictures", async (original) => {
  const { HILLS } = await import("../__fixtures__/export-set");
  const picture = () => ({ bytes: Uint8Array.from(atob(HILLS), (letter) => letter.charCodeAt(0)), width: 360, height: 220 });
  return {
    ...(await original<object>()),
    readPicture: async () => picture(),
    stillPicture: async () => picture(),
    lonePictures: async (_work: unknown, parts: ReadonlyArray<{ key: string }>) => new Map(parts.map(({ key }) => [key, [picture()]])),
  };
});

import { setPractice } from "../../data/practice";
import { exportSetAnswer } from "../__fixtures__/export-set";
import { exportNotes } from "../export-notes";
import type { LoadedWork } from "../paper-load";

const load = async (artifactId: string) => (await import("../paper-load")).loadPaperWork({ artifactId, title: "", kind: "document" } as never, exportNotes());
const drawn = async (work: LoadedWork, node: ReactNode) => {
  const { PaperStage } = await import("../paper-embed");
  return renderToStaticMarkup(<PaperStage given={work}>{node}</PaperStage>);
};
/** A board is drawn once it knows its width, so it has to stand on a page. */
const mounted = async (work: LoadedWork, node: ReactNode) => {
  const { PaperStage } = await import("../paper-embed");
  const wide = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  try {
    return render(<PaperStage given={work}>{node}</PaperStage>).container.innerHTML;
  } finally {
    wide.mockRestore();
    vi.unstubAllGlobals();
    cleanup();
  }
};
const onPaper = async (work: LoadedWork, embedId: string) => {
  const { PaperEmbed } = await import("../paper-embed");
  return drawn(work, <PaperEmbed embedId={embedId} />);
};
const wordXml = async (work: LoadedWork) => strFromU8(unzipSync(await (await import("../office-files")).wordFile([work]))["word/document.xml"]!);

beforeAll(() => setPractice(exportSetAnswer));
afterAll(() => setPractice(null));

describe("embeds", () => {
  it("are drawn from what was read, whole, whether or not anyone scrolled to them", async () => {
    const work = await load("work-document");
    expect(await onPaper(work, "embed-range")).toContain("Medium");
    expect(await onPaper(work, "embed-slides")).toContain("Smaller chips react faster");
    const { PaperEmbed } = await import("../paper-embed");
    expect(await mounted(work, <PaperEmbed embedId="embed-board" />)).toContain("Collision theory");
    expect(await onPaper(work, "embed-quiz")).toContain("Which reacts fastest");
    expect(await onPaper(work, "embed-code")).toContain("volume / time");
    expect(await onPaper(work, "embed-page")).toContain("data:image/svg+xml");
    const cards = await onPaper(work, "embed-cards");
    expect(cards).toContain("more surface");
    // Only the chosen cards, and nothing to press.
    expect(cards).not.toContain("Name what you see");
    expect(cards).not.toContain("<button");
  }, 120_000);

  it("become the thing itself in an Office file, and a picture where there is none", async () => {
    const work = await load("work-document");
    const { officePieces } = await import("../office-embeds");
    const kinds = (id: string) => officePieces(work.embeds.get(id), work.stills, work.notes).map(({ kind }) => kind);
    expect(kinds("embed-range")).toEqual(["table"]);
    expect(kinds("embed-graph")).toEqual(["chart"]);
    expect(kinds("embed-code")).toEqual(["code"]);
    for (const id of ["embed-slides", "embed-board", "embed-cards", "embed-quiz", "embed-page"]) expect(kinds(id)).toEqual(["picture"]);
    expect(kinds("embed-gone")).toEqual(["missing"]);
  }, 60_000);

  it("stay where they stand inside a callout and a quote", async () => {
    const work = await load("work-document");
    const { documentNodes, wordParts } = await import("../office-document");
    type Node = { type: string; content?: Node[] };
    const inside = (node: Node): string[] => [node.type, ...(node.content ?? []).flatMap(inside)];
    const nodes = documentNodes(work) as Node[];
    const { json } = await wordParts(work, nodes as never);
    const top = (json as Node).content!;
    const all = top.flatMap(inside);
    expect(all).not.toContain("spectraReference");
    expect(inside(top.find(({ type }) => type === "callout")!)).toContain("image");
    expect(inside(top.find(({ type }) => type === "blockquote")!)).toContain("chart");
  }, 60_000);

  it("on a slide show the thing, not “Access unavailable”", async () => {
    const work = await load("work-deck");
    expect(work.embeds.size).toBeGreaterThan(0);
    for (const id of work.embeds.keys()) {
      const html = await onPaper(work, id);
      expect(html).not.toMatch(/unavailable|couldn.t be read/i);
      expect(html.length).toBeGreaterThan(400);
    }
  }, 60_000);

  it("that are gone are named, and said after", async () => {
    const work = await load("work-document");
    expect(await onPaper(work, "embed-gone")).toContain("paper-missing");
    expect(work.notes.list().join(" ")).toMatch(/Rate cards/);
  });
});

describe("a document", () => {
  it("keeps the paper it was written on", async () => {
    const work = await load("work-letter");
    const { documentPaper, sheetSize } = await import("../paper-document");
    expect(sheetSize(documentPaper(work.content).geometry)).toEqual({ width: 1056, height: 816 });
    const page = /<w:pgSz [^>]*>/.exec(await wordXml(work))![0];
    expect(page).toContain('w:w="15840"');
    expect(page).toContain('w:h="12240"');
    expect(page).toContain('w:orient="landscape"');
  }, 60_000);

  it("keeps the words around a link that leads nowhere", async () => {
    const work = await load("work-letter");
    const paragraph = { type: "paragraph", content: [{ type: "text", text: "Before " }, { type: "text", text: "a broken link", marks: [{ type: "link", attrs: { href: "http://[broken" } }] }, { type: "text", text: " and after." }] };
    const xml = await wordXml({ ...work, content: { tiptap: { type: "doc", content: [paragraph] } } });
    for (const words of ["Before ", "a broken link", " and after."]) expect(xml).toContain(words);
  }, 60_000);

  it("carries its embeds, equations and notes into Word", async () => {
    const xml = await wordXml(await load("work-document"));
    expect(xml).toContain("<m:oMath");
    expect(xml).toContain("w:footnoteReference");
    expect(xml).toContain("w:endnoteReference");
    expect(xml).toMatch(/<c:chart /);
    // The embedded sheet range is a table with its worked-out means.
    expect(xml).toContain("1.31");
    expect(xml).toContain("Medium");
  }, 60_000);
});

describe("drawn things", () => {
  it("print with their canvases and ticks, which a copy of an element leaves behind", async () => {
    const { PaperPrint } = await import("../paper-print");
    const element = document.createElement("section");
    element.innerHTML = `<canvas width="10" height="10"></canvas><input type="checkbox"><input type="checkbox">`;
    element.querySelector("canvas")!.toDataURL = () => "data:image/png;base64,AAAA";
    element.querySelector("input")!.checked = true;
    const print = new PaperPrint();
    print.page({ element, width: 794, height: 1123 });
    const { html } = (print as unknown as { sheets: Array<{ html: HTMLElement }> }).sheets[0]!;
    expect(html.querySelector("canvas")).toBeNull();
    expect(html.querySelector("img")!.src).toBe("data:image/png;base64,AAAA");
    expect([...html.querySelectorAll("input")].map((box) => box.hasAttribute("checked"))).toEqual([true, false]);
  });

  it("on a board keep their ink", async () => {
    const work = await load("work-board");
    const { BoardView } = await import("../../whiteboard/board-view");
    const html = await mounted(work, <BoardView content={work.content} pageId="page-1" />);
    expect(html).toContain("#1d4ed8");
    expect(html).toContain("#fde047");
  }, 60_000);
});

describe("a sheet", () => {
  it("prints its cells, every row and column once, not the app's screen", async () => {
    const { normalizeSheetsContent, sheetsCalculation } = await import("../../sheets/model");
    const { planSheet, sheetTracks } = await import("../sheet-pages");
    const cells: Record<string, { value: string | number }> = { AD1: { value: "Far right" } };
    for (let row = 1; row <= 400; row += 1) cells[`A${row}`] = { value: row };
    const book = normalizeSheetsContent({ activeSheetId: "s", sheets: [{ id: "s", name: "Data", cells, frozenRows: 1 }] });
    const sheet = book.sheets[0]!;
    const plan = planSheet(sheet, sheetTracks(sheet, sheetsCalculation(book)));
    expect([...new Set(plan.pages.flatMap(({ rows }) => rows))]).toHaveLength(400);
    expect([...new Set(plan.pages.flatMap(({ columns }) => columns))]).toHaveLength(30);
    // The frozen row heads every page after the first.
    expect(plan.pages.filter(({ headRows }) => !headRows.length).every(({ rows }) => rows[0] === 0)).toBe(true);
  }, 60_000);
});

describe("a quiz", () => {
  it("offers and fills the formats that were written and never offered", async () => {
    const { formatsOf } = await import("../export-plan");
    expect(formatsOf("quiz")).toEqual(expect.arrayContaining(["json", "csv", "qti", "moodle", "kahoot"]));
    const work = await load("work-quiz");
    const { moodleXml, qtiFile, quizData, quizRows } = await import("../../quiz/quiz-files");
    expect(JSON.parse(quizData(work)).questions).toHaveLength(8);
    expect(quizRows(work)).toContain("Volume = cm³ | Time = s");
    expect((await moodleXml(work)).match(/<question type=/g)!.length).toBeGreaterThanOrEqual(8);
    const items = Object.keys(unzipSync(await qtiFile(work))).filter((name) => /item|question|q\d/i.test(name) && name.endsWith(".xml"));
    expect(items.length).toBeGreaterThanOrEqual(8);
  }, 60_000);
});

describe("answers", () => {
  it("are printed wherever the question keeps them", async () => {
    const work = await load("work-quiz");
    const { PaperQuiz } = await import("../paper-quiz");
    const html = await drawn(work, <PaperQuiz title="Quiz" questions={(work.content as { questions: never[] }).questions} />);
    for (const answer of ["gradient", "Powder", "Weigh", "1.5"]) expect(html.slice(html.indexOf("Answers"))).toContain(answer);
  });

  it("and questions read as words where a tool takes no equations", async () => {
    const { equationText } = await import("../equation-text");
    expect(["r \\propto A", "x^2 + y_1", "\\frac{a+b}{2}", "\\sqrt{x}", "e^{-x/2}"].map(equationText)).toEqual(["r ∝ A", "x²+y₁", "(a+b)/2", "√x", "e^(-x/2)"]);
  });
});

describe("an embed in a question or on a card", () => {
  const inWords = `<div data-spectra-reference="" data-reference-id="embed-range" sourceartifactid="work-sheet">Embed</div>`;
  const withOne = async (artifactId: string, key: "questions" | "cards", fields: string[]) => {
    const [work, page] = [await load(artifactId), await load("work-document")];
    const items = (work.content as Record<string, Array<Record<string, unknown>>>)[key]!;
    return { ...work, embeds: page.embeds, content: { ...(work.content as object), [key]: items.map((item, at) => (at ? item : { ...item, ...Object.fromEntries(fields.map((field) => [field, `<p>Read this</p>${inWords}`])) })) } } as LoadedWork;
  };

  it("goes as a picture where a file takes pictures", async () => {
    const { moodleXml, qtiFile } = await import("../../quiz/quiz-files");
    const quiz = await withOne("work-quiz", "questions", ["prompt", "explanation"]);
    const xml = await moodleXml(quiz);
    // Beside each of the two texts that show it, so Moodle finds it there.
    expect(xml.match(/<file name="embed-1.png"/g)).toHaveLength(2);
    expect(xml).toContain('src="@@PLUGINFILE@@/embed-1.png"');
    const qti = unzipSync(await qtiFile(quiz));
    expect(Object.keys(qti)).toContain("images/embed-1.png");
    expect(strFromU8(qti["items/question-1.xml"]!)).toContain('src="../images/embed-1.png"');
    expect(strFromU8(qti["imsmanifest.xml"]!).match(/href="images\/embed-1.png"/g)).toHaveLength(1);
  }, 60_000);

  it("is left out of a file of words, which says so", async () => {
    const { quizData, quizRows } = await import("../../quiz/quiz-files");
    const { cardRows, quizletText } = await import("../../flashcards/deck-files");
    const quiz = await withOne("work-quiz", "questions", ["prompt"]);
    const deck = await withOne("work-cards", "cards", ["front", "explanation"]);
    for (const made of [quizData(quiz), quizRows(quiz), cardRows(deck), quizletText([deck])]) {
      expect(made).toContain("Read this");
      expect(made).not.toMatch(/data-spectra-reference|\[\[embed:|Embed</);
    }
    expect(quiz.notes.list().join(" ")).toContain("embed");
    expect(deck.notes.list().join(" ")).toContain("embed");
  });
});

describe("cards", () => {
  it("go to Anki and Quizlet with both sides", async () => {
    const work = await load("work-cards");
    const { quizletText } = await import("../../flashcards/deck-files");
    const text = quizletText([work]);
    expect(text).toContain("What is a rate?");
    // Quizlet takes only letters, so an equation is written in them.
    expect(text).toContain("The slope, r = ΔV/Δt");
  });
});
