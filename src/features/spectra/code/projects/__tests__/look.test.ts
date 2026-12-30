// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

vi.mock("../use-code", () => ({}));

import { colorsOf, keepLooks, keptLooks, linesFor, lookOfContent, shapeOf, wordsOn } from "../home/look";
import { pathOnBoard, pictureKind } from "../home/project-picture";

describe("what a project looks like from outside", () => {
  it("keeps how long the words are, never the words", () => {
    expect(shapeOf("const secret = 1;\n\n  run(secret)\n\tx")).toEqual([[0, 5, 6, 1, 2], [2, 11], [2, 1]]);
    expect(shapeOf(`${"a".repeat(300)} b`)).toEqual([[0, 96]]);
    expect(shapeOf("x\n".repeat(200))).toHaveLength(44);
  });

  it("takes the ground and the strongest colours that are apart from each other", () => {
    expect(colorsOf("body{background:#111} a{color:#ff3300} b{color:#ff3a08} c{color:#0af} d{color:#888}")).toEqual({ ground: "#111111", colors: ["#ff3300", "#00aaff"] });
    expect(colorsOf("p{color:red}")).toEqual({ ground: null, colors: [] });
    expect([wordsOn("#111111"), wordsOn("#ffffff")]).toEqual(["#f7f5f0", "#1b1a17"]);
  });

  it("knows a small project by its largest program and its page's title", () => {
    const content = { files: [{ path: "index.html", source: "<title>Snake</title><style>body{background:#0b1f14}</style>" }, { path: "app.js", source: "const a = 1;\nconst b = 2;" }] };
    expect(lookOfContent(content)).toMatchObject({ language: "JavaScript", title: "Snake", ground: "#0b1f14" });
    expect(lookOfContent(null)).toBeUndefined();
  });

  it("shows a board for a game, a page for a page, the command for a program, and nothing before there is something", () => {
    const look = { lines: [[0, 4]], language: "Python", ground: null, colors: [], title: null };
    const kind = (about: { kind: string; start: string | null; page: string | null } | null, more = {}) => pictureKind({ about, placed: true, projectId: "p" }, { ...look, ...more });
    expect(kind({ kind: "Game", start: null, page: "index.html" })).toBe("game");
    expect(kind({ kind: "Website", start: null, page: "index.html" })).toBe("page");
    expect(kind({ kind: "Python", start: "python main.py", page: null })).toBe("terminal");
    expect(kind({ kind: "Python", start: null, page: null })).toBe("none");
    expect([kind(null), kind(null, { language: "HTML" }), kind(null, { lines: [] })]).toEqual(["terminal", "page", "none"]);
  });

  it("keeps how a project looked for when its computer isn't there, the latest forty", () => {
    const look = (language: string) => ({ lines: [[0, 3]], language, ground: null, colors: [], title: null });
    keepLooks({ a: look("old"), b: look("b") });
    keepLooks({ a: look("new") });
    expect(Object.entries(keptLooks()).map(([id, one]) => [id, one.language])).toEqual([["a", "new"], ["b", "b"]]);
    keepLooks(Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`p${index}`, look("p")])));
    expect(Object.keys(keptLooks())).toHaveLength(40);
    expect(keptLooks().a).toBeUndefined();
    localStorage.setItem("spectra:code:looks", "{broken");
    expect(keptLooks()).toEqual({});
  });

  it("draws the same project the same way, and a walk that never crosses itself", () => {
    expect(linesFor("a")).toEqual(linesFor("a"));
    expect(linesFor("a")).not.toEqual(linesFor("b"));
    for (const seed of ["a", "b", "snake", "z97e52hqjh"]) {
      const cells = pathOnBoard(seed);
      expect(cells.length).toBeGreaterThan(2);
      expect(new Set(cells.map(String)).size).toBe(cells.length);
      expect(cells.every(([x, y]) => x >= 0 && x < 14 && y >= 0 && y < 7)).toBe(true);
    }
  });
});
