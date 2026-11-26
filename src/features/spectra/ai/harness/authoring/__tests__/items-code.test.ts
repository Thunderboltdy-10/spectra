import { describe, expect, it } from "vitest";
import { resolveArtifactWriteInput } from "../../../../operations/artifact-write-content";
import { applyCodeEdits, codeFromSpec, codeOutline, codeReadback } from "../code";
import {
  applyListEdits,
  applyPlannerTaskEdits,
  listFromSpec,
  listOutline,
  listProblems,
  listReadback,
  plannerTaskFromSpec,
  plannerTaskOutline,
  plannerTime,
} from "../items";
import { AuthoringError, sequentialIdFactory } from "../shared";

const cards = Array.from({ length: 8 }, (_, index) => ({ front: `Term ${index + 1}?`, back: `Meaning ${index + 1}` }));

describe("flashcard and quiz authoring", () => {
  it("builds an eight-card deck that the writer accepts", () => {
    const deck = listFromSpec("flashcard_deck", { items: cards }, sequentialIdFactory());
    expect((deck.cards as unknown[]).length).toBe(8);
    expect(listProblems("flashcard_deck", deck)).toEqual([]);
    expect(listOutline("flashcard_deck", deck)).toMatch(/^8 cards/);
    expect(() => resolveArtifactWriteInput("flashcard_deck", null, { content: deck }, "")).not.toThrow();
  });

  it("updates, moves, deletes and replaces cards atomically", () => {
    const deck = listFromSpec("flashcard_deck", { items: cards }, sequentialIdFactory());
    const before = JSON.stringify(deck);
    const next = applyListEdits("flashcard_deck", deck, [
      { op: "update", item: 2, back: "A better meaning" },
      { op: "move", item: 8, to: 1 },
      { op: "delete", items: [3] },
      { op: "replace", find: "Term 5?", replace: "Term five?" },
    ]);
    const fronts = (next.cards as Array<{ front: string }>).map((card) => card.front);
    expect(fronts[0]).toBe("Term 8?");
    expect(fronts).toContain("Term five?");
    expect(fronts).toHaveLength(7);
    expect(listReadback("flashcard_deck", next, deck)).toMatch(/Changed or new:/);
    expect(() =>
      applyListEdits("flashcard_deck", deck, [
        { op: "update", item: 1, back: "x" },
        { op: "update", item: 40, back: "y" },
      ]),
    ).toThrow(/Edit 2 \(update\): card 40 does not exist; there are 8/);
    expect(JSON.stringify(deck)).toBe(before);
  });

  it("checks quiz answers against options at write time", () => {
    const quiz = listFromSpec(
      "quiz",
      {
        items: [
          { prompt: "2 + 2?", type: "multiple_choice", options: ["3", "4", "5"], answer: "4", explanation: "Add." },
          { prompt: "Water boils at 100 °C at sea level.", type: "true_false", answer: "True" },
          { prompt: "Pick the primes", type: "select_all", options: ["2", "4", "5"], answer: ["2", "5"] },
          { prompt: "Match", type: "matching", pairs: [{ left: "H", right: "Hydrogen" }, { left: "O", right: "Oxygen" }] },
        ],
        settings: { instructions: "Answer every question." },
      },
      sequentialIdFactory(),
    );
    expect(listProblems("quiz", quiz)).toEqual([]);
    expect(() => resolveArtifactWriteInput("quiz", null, { content: quiz }, "")).not.toThrow();
    expect(() =>
      applyListEdits("quiz", quiz, [{ op: "add", items: [{ prompt: "Capital of France?", options: ["Paris", "Rome"], answer: "Lyon" }] }]),
    ).toThrow(/Edit 1 \(add\) items\[0\]: answer must be exactly one of the options/);
    expect(listOutline("quiz", quiz)).toMatch(/1\. \[multiple_choice\] 2 \+ 2\?\n {3}options: 3 \| 4 \| 5\n {3}answer: 4/);
  });

  it("opens a quiz for attempts and closes it again, as the studio's Publish and Unpublish", () => {
    const quiz = listFromSpec("quiz", { items: [{ prompt: "2 + 2?", options: ["3", "4"], answer: "4" }] }, sequentialIdFactory());
    expect(listOutline("quiz", quiz)).toContain("Not published: closed to new attempts.");
    const open = applyListEdits("quiz", quiz, [{ op: "publish" }]);
    expect(open).toMatchObject({ published: true, publishedAt: expect.any(Number) });
    expect(listOutline("quiz", open)).toContain("Published: open for attempts.");
    expect(() => resolveArtifactWriteInput("quiz", quiz, { content: open }, "")).not.toThrow();
    const closed = applyListEdits("quiz", open, [{ op: "unpublish" }]);
    expect(closed.published).toBe(false);
    expect(closed.questions).toEqual(open.questions);
    // Publishing checks the quiz as it is after every edit in the call.
    expect(() => applyListEdits("quiz", quiz, [{ op: "publish" }, { op: "add", items: [{ prompt: "Explain osmosis.", type: "short_answer" }] }])).toThrow(
      /cannot open for attempts yet/,
    );
    const deck = listFromSpec("flashcard_deck", { items: [{ front: "a", back: "b" }] }, sequentialIdFactory());
    expect(() => applyListEdits("flashcard_deck", deck, [{ op: "publish" }])).toThrow(/is not published/);
  });
});

describe("planner task authoring", () => {
  it("resolves dates in the task's time zone and edits subtasks", () => {
    const task = plannerTaskFromSpec(
      { title: "History essay", due: "2026-10-10", subtasks: ["Outline", "Draft", "Edit"], priority: "high" },
      "Europe/Madrid",
      sequentialIdFactory(),
    );
    expect(task.dueAt).toBe(Date.parse("2026-10-10T23:59:00+02:00"));
    expect(task.allDay).toBe(true);
    const next = applyPlannerTaskEdits(task, [
      { op: "update_subtask", subtask: "Outline", done: true },
      { op: "set", status: "doing" },
    ]);
    expect(plannerTaskOutline(next)).toMatch(/\[doing, high priority\][\s\S]*1\. \[x\] Outline/);
    expect(() => resolveArtifactWriteInput("planner_task", null, { content: next }, "")).not.toThrow();
    expect(() => applyPlannerTaskEdits(task, [{ op: "set", due: "next friday" }])).toThrow(AuthoringError);
    expect(plannerTime("2026-01-15T09:00", "Europe/Madrid", "x", "due")).toBe(Date.parse("2026-01-15T09:00:00+01:00"));
  });

  it("holds every task in one shape: a day, a due time, or a start and an end", () => {
    const span = plannerTaskFromSpec({ title: "Revise maths", start: "2026-10-10T16:00", end: "2026-10-10T18:00" }, "Europe/Madrid");
    expect(span).toMatchObject({ startAt: Date.parse("2026-10-10T16:00:00+02:00"), dueAt: Date.parse("2026-10-10T18:00:00+02:00"), allDay: false });
    expect(span.endAt).toBeUndefined();
    expect(plannerTaskOutline(span)).toMatch(/^When: /m);
    const deadline = plannerTaskFromSpec({ title: "Hand in", start: "2026-10-10T15:00" }, "Europe/Madrid");
    expect(deadline).toMatchObject({ dueAt: Date.parse("2026-10-10T15:00:00+02:00"), allDay: false });
    expect(deadline.startAt).toBeUndefined();
  });
});

describe("code authoring", () => {
  it("sets the accessibility metadata publishing requires at create time and without rewriting files", () => {
    const original = codeFromSpec({
      files: [{ path: "index.html", source: "<main>Interactive oscillator</main>" }],
      title: "Spring oscillator", description: "A spring and mass oscillate about equilibrium.",
    });
    expect(original.accessibility).toMatchObject({ title: "Spring oscillator", description: "A spring and mass oscillate about equilibrium." });
    const next = applyCodeEdits(original, [{ op: "set_accessibility", title: "Oscillation", description: "Use the sliders to change the mass and spring constant.", reducedMotion: true }]);
    expect(next.accessibility).toEqual({ title: "Oscillation", description: "Use the sliders to change the mass and spring constant.", reducedMotion: true });
    expect(next.files).toEqual(original.files);
    expect(() => resolveArtifactWriteInput("code", original, { content: next }, "")).not.toThrow();
    expect(() => applyCodeEdits(original, [{ op: "set_accessibility", title: "", description: "" }])).toThrow(/non-empty accessible title/);
  });

  it("creates files, edits by find-and-replace and reads back the changed lines", () => {
    const code = codeFromSpec(
      { files: [{ path: "index.html", source: "<main>\n  <h1>Hello</h1>\n</main>" }, { path: "app.js", source: "console.log(1);" }] },
      sequentialIdFactory(),
    );
    expect(code.runtime).toBe("browser");
    expect(code.files.find((file) => file.id === code.entryFileId)?.path).toBe("index.html");
    const next = applyCodeEdits(code, [{ op: "replace", file: "index.html", find: "<h1>Hello</h1>", replace: "<h1>Hello, class</h1>" }]);
    const html = next.files.find((file) => file.path === "index.html")!;
    expect(html.lineIds?.[0]).toBe(code.files.find((file) => file.path === "index.html")!.lineIds?.[0]);
    expect(codeReadback(next, code)).toMatch(/index\.html lines 1-3 now:[\s\S]*Hello, class/);
    expect(codeOutline(next, { file: "app.js" })).toMatch(/1 {2}console\.log\(1\);/);
    expect(() => resolveArtifactWriteInput("code", null, { content: next }, "")).not.toThrow();
    expect(() => applyCodeEdits(code, [{ op: "replace", find: "x", replace: "y" }])).toThrow(/file is required/);
    expect(() => applyCodeEdits(code, [{ op: "replace", file: "app.js", find: "nothing", replace: "y" }])).toThrow(
      /Edit 1 \(replace\): `find` text "[^"]*" is not in app\.js/,
    );
  });
});

describe("reading a big project", () => {
  const big = codeFromSpec(
    { files: [
      { path: "src/data.js", source: `export const rows = [];\n${"// data\n".repeat(3_000)}` },
      { path: "index.html", source: '<script type="module" src="src/main.js"></script>' },
      { path: "src/main.js", source: 'import { rows } from "./data.js";\nexport function draw() {\n  return rows;\n}' },
    ], entry: "index.html" },
    sequentialIdFactory(),
  );

  it("names every file and what it offers, with those that fit", () => {
    const read = codeOutline(big);
    expect(read).toMatch(/src\/data\.js \(\d+ lines\): rows/);
    expect(read).toMatch(/src\/main\.js \(4 lines\): draw/);
    expect(read).toContain("--- src/main.js");
    expect(read).not.toContain("--- src/data.js");
    expect(read.length).toBeLessThan(13_000);
  });

  it("finds text across its files, and goes on from where a long file stops", () => {
    expect(codeOutline(big, { find: "ROWS" })).toBe("src/data.js:1  export const rows = [];\nsrc/main.js:1  import { rows } from \"./data.js\";\nsrc/main.js:3  return rows;");
    expect(codeOutline(big, { find: "/^export function/" })).toMatch(/^src\/main\.js:2/);
    expect(codeOutline(big, { find: "nowhere" })).toBe('Nothing has "nowhere".');
    expect(() => codeOutline(big, { find: "/(/" })).toThrow(/not a valid/);
    const part = codeOutline(big, { file: "src/data.js" });
    const from = Number(/read from (\d+)/.exec(part)![1]);
    expect(codeOutline(big, { file: "src/data.js", from, to: from })).toContain(`${from}  // data`);
  });
});

describe("flattened code sources", () => {
  it("restores line breaks a model wrote as escapes", async () => {
    const { unescapeFlattenedSource } = await import("../../../../code/model");
    const flat = 'const a = 1;\nconst b = 2;\nfunction add() {\n  return a + b;\n}\nconsole.log("sum", add());';
    expect(unescapeFlattenedSource(flat).split("\n")).toHaveLength(6);
    const real = 'const greeting = "hello\nworld"; console.log(greeting.toUpperCase(), greeting.length, 42);';
    expect(unescapeFlattenedSource(real)).toBe(real);
  });
});
