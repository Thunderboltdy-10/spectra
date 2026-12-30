import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { initializeNativeArtifactDocument, nativeArtifactProjection } from "../../../../scripts/collaboration-native-projection.mjs";
import { keptTextEmbeds, textEmbeds, withEmbedAt, withoutEmbedded, withEmbedMarks, withTextEmbeds, wordsWithoutEmbeds, writtenEmbed } from "../../../../shared/text-embeds";
import { applyListEdits, applyPlannerTaskEdits, listOutline, plannerTaskOutline } from "../ai/harness/authoring/items";
import { roomRegionNames } from "../ai/room-region-names";
import { singleTaskView } from "../plan/model";
import { insertOperationReference, removeOperationReference, textEmbedPlaces } from "../operations/reference-content";
import { nameFromStored } from "../rich-content/adapters";

const html = (id: string, work = "graph") => writtenEmbed({ embedId: id, workId: work, hostId: "host" }, true);
const line = (id: string, work = "graph") => writtenEmbed({ embedId: id, workId: work }, false);

describe("the words around an embed", () => {
  it("are read without it, and with its mark by the AI", () => {
    expect(wordsWithoutEmbeds(`<p>Read</p>${html("a")}<p>this</p>`)).toBe("<p>Read</p> <p>this</p>");
    expect(withEmbedMarks(`<p>Read</p>${html("a")}`)).toBe("<p>Read</p>[[embed:a]]");
    expect(withEmbedMarks(`Read\n\n${line("a")}`)).toBe("Read\n\n[[embed:a]]");
    expect(textEmbeds(html("a", 'b">c'))).toEqual([{ embedId: "a", workId: "b&quot;>c" }]);
  });

  it("name what holds them, never with the mark", () => {
    expect(nameFromStored(`<p>Read</p>${html("a")}`, "Untitled")).toBe("Read");
    expect(nameFromStored(html("a"), "Untitled")).toBe("An embedded artifact");
    expect(nameFromStored(line("a"), "Untitled")).toBe("An embedded artifact");
    expect(nameFromStored("<p></p>", "Untitled")).toBe("Untitled");
  });

  it("keep their place when a copy gets embeds of its own", () => {
    const copy = withTextEmbeds({ prompt: `${html("first")}<p>x</p>`, explanation: line("second") }, new Map([["first", "own"], ["second", null]]));
    expect(textEmbeds(copy)).toEqual([{ embedId: "own", workId: "graph" }]);
    expect(copy.explanation).toBe("");
  });
});

describe("placing one", () => {
  it("goes beside the block that says some words, first or last", () => {
    const text = "<p>One <strong>two</strong></p><ul><li><p>three</p></li></ul><p>four</p>";
    expect(withEmbedMarks(withEmbedAt(text, { embedId: "a" }, { after: "one two" }))).toBe("<p>One <strong>two</strong></p>[[embed:a]]<ul><li><p>three</p></li></ul><p>four</p>");
    expect(withEmbedMarks(withEmbedAt(text, { embedId: "a" }, { before: "three" }))).toBe("<p>One <strong>two</strong></p>[[embed:a]]<ul><li><p>three</p></li></ul><p>four</p>");
    expect(withEmbedMarks(withEmbedAt(text, { embedId: "a" }))).toBe(`${text}[[embed:a]]`);
    expect(withEmbedAt("Read\n\nWrite", { embedId: "a", workId: "g" }, { at: "start" })).toBe("[[embed:a|g]]\n\nRead\n\nWrite");
    expect(withEmbedAt("", { embedId: "a" })).toBe("[[embed:a]]");
  });

  it("says when the words aren't there, or are there twice", () => {
    expect(() => withEmbedAt("<p>One</p>", { embedId: "a" }, { after: "two" })).toThrow(/Nothing there reads "two"/);
    expect(() => withEmbedAt("One\n\nOne", { embedId: "a" }, { after: "One" })).toThrow(/2 places/);
  });
});

describe("words written again", () => {
  it("keep an embed they say nothing of: first when it was first, last otherwise", () => {
    expect(withEmbedMarks(keptTextEmbeds(`<p>Old</p>${html("a")}`, "<p>New</p>"))).toBe("<p>New</p>[[embed:a]]");
    expect(withEmbedMarks(keptTextEmbeds(`${html("a")}${html("b")}<p>Old</p>`, "<p>New</p>"))).toBe("[[embed:a]][[embed:b]]<p>New</p>");
    expect(keptTextEmbeds(`<p>Old</p>${html("a")}`, "New")).toBe("New\n\n[[embed:a|graph]]");
    expect(keptTextEmbeds(`Old\n\n${line("a")}`, "")).toBe("[[embed:a|graph]]");
  });

  it("put it where its mark is", () => {
    expect(keptTextEmbeds(`Old\n\n${line("a")}`, "Before [[embed:a]] after")).toBe("Before\n\n[[embed:a|graph]]\n\nafter");
    expect(keptTextEmbeds(`<p>Old</p>${html("a")}`, "<p>1</p>[[embed:a]]<p>2</p>")).toBe(`<p>1</p>${html("a")}<p>2</p>`);
  });

  it("leave alone what holds none", () => {
    expect(keptTextEmbeds("Old", "  New ")).toBe("  New ");
  });
});

describe("what the AI does with them", () => {
  const question = (id: string, prompt: string, extra = {}) => ({ id, type: "short_answer", prompt, correctAnswer: "yes", ...extra });
  const quiz = { questions: [question("q1", `<p>What does it show?</p>${html("a")}`), question("q2", "Why?")], settings: {} };
  const ids = (content: unknown) => textEmbeds(content).map(({ embedId }) => embedId);

  it("reads a mark, never the element, however long the words are", () => {
    const outline = listOutline("quiz", { ...quiz, questions: [...quiz.questions, question("q3", `<p>${"long ".repeat(80)}</p>${html("c")}`)] });
    expect(outline).toContain("[[embed:a]]");
    expect(outline).toContain("[[embed:c]]");
    expect(outline).toContain("read_embeds");
    expect(outline).not.toContain("data-spectra-reference");
    expect(listOutline("quiz", { questions: [question("q", "Why?")] })).not.toContain("embed");
    expect(plannerTaskOutline({ taskTitle: "T", description: `Do it\n\n${line("a")}` })).toContain("[[embed:a]]");
  });

  it("keeps the embed when it rewrites a question, a card or a task", () => {
    const next = applyListEdits("quiz", quiz, [{ op: "update", item: 1, prompt: "What does the graph tell you?" }]);
    expect((next.questions as Array<{ prompt: string }>)[0]!.prompt).toBe("What does the graph tell you?\n\n[[embed:a|graph]]");
    const deck = { cards: [{ id: "c", variant: "basic", front: `${html("a")}<p>Old</p>`, back: "B", explanation: line("b") }] };
    expect(ids(applyListEdits("flashcard_deck", deck, [{ op: "update", item: 1, front: "New", explanation: "" }]))).toEqual(["a", "b"]);
    expect(applyPlannerTaskEdits({ taskTitle: "T", description: `Old\n\n${line("a")}` }, [{ op: "set", description: "New" }]).description).toBe("New\n\n[[embed:a|graph]]");
  });

  it("moves it between the words of one question", () => {
    const next = applyListEdits("quiz", quiz, [{ op: "update", item: 1, prompt: "What?", explanation: "See\n\n[[embed:a]]" }]);
    expect((next.questions as unknown[])[0]).toMatchObject({ prompt: "What?" });
    expect(ids(next)).toEqual(["a"]);
  });

  it("replaces words beside it", () => {
    const next = applyListEdits("quiz", quiz, [{ op: "replace", find: "What does", replace: "What did" }]);
    expect(withEmbedMarks((next.questions as Array<{ prompt: string }>)[0]!.prompt)).toContain("What did it show?");
    expect(ids(next)).toEqual(["a"]);
  });

  it("can't make one up, or show one record twice", () => {
    expect(() => applyListEdits("quiz", quiz, [{ op: "update", item: 2, prompt: "See [[embed:zzz]]" }])).toThrow(/insert_reference/);
    expect(() => applyListEdits("quiz", quiz, [{ op: "update", item: 2, prompt: "See [[embed:a]]" }])).toThrow(/two places/);
  });

  const reference = { embedId: "new", placementOperationId: "op", containerRegionId: "r", sourceArtifactId: "graph", containerId: "host" };

  it("embeds in the question, card or task it names", () => {
    const at = (type: string, content: unknown, place = {}) => insertOperationReference(type, content, reference, place) as Record<string, never>;
    expect((at("quiz", quiz, { item: "2" }).questions as Array<{ prompt: string }>)[1]!.prompt).toBe("Why?\n\n[[embed:new|graph]]");
    expect((at("quiz", quiz, { after: "What does it show" }).questions as Array<{ prompt: string }>)[0]!.prompt).toBe(`<p>What does it show?</p>${html("new")}${html("a")}`);
    const deck = { cards: [{ id: "c", variant: "basic", front: "F", back: "B" }, { id: "g", variant: "cloze", front: "{{c1::x}}", back: "" }] };
    expect((at("flashcard_deck", deck, { item: "card 1", field: "back" }).cards as unknown[])[0]).toMatchObject({ front: "F", back: "B\n\n[[embed:new|graph]]" });
    expect((at("flashcard_deck", deck, { item: "g" }).cards as unknown[])[1]).toMatchObject({ front: "{{c1::x}}", explanation: "[[embed:new|graph]]" });
    expect(() => at("flashcard_deck", deck, { item: "g", field: "front" })).toThrow(/explanation/);
    expect(at("planner_task", { taskTitle: "T" }).description).toBe("[[embed:new|graph]]");
  });

  it("asks which one, does it once, and takes it out again", () => {
    expect(() => insertOperationReference("quiz", quiz, reference)).toThrow(/from 1 to 2/);
    expect(() => insertOperationReference("quiz", quiz, reference, { item: "9" })).toThrow(/there are 2/);
    const once = insertOperationReference("quiz", quiz, reference, { item: "1" });
    expect(insertOperationReference("quiz", once, reference, { item: "1" })).toBe(once);
    expect(removeOperationReference("quiz", once, "new")).toEqual({ content: quiz, removed: 1 });
  });

  // Opening a task gives it a plan with one task in it, and its page reads the words there.
  const opened = (extra = {}) => ({ taskTitle: "T", description: "Read", status: "todo", subtasks: [], tasks: [{ id: "task-1", title: "T", description: "Read", status: "todo", checklist: [] }], sections: [], milestones: [], ...extra });

  it("reaches the words the page of an opened task shows", () => {
    const placed = insertOperationReference("planner_task", opened(), reference);
    expect(singleTaskView(placed).description).toBe("Read\n\n[[embed:new|graph]]");
    const edited = applyPlannerTaskEdits(placed, [{ op: "set", description: "Read it all", status: "done", estimateMinutes: 30 }, { op: "add_subtasks", subtasks: ["Start"] }]);
    expect(singleTaskView(edited)).toMatchObject({ description: "Read it all\n\n[[embed:new|graph]]", status: "done", estimateMinutes: 30, subtasks: [{ title: "Start" }] });
    expect(plannerTaskOutline(edited)).toContain("Read it all");
    expect(ids(removeOperationReference("planner_task", edited, "new").content)).toEqual([]);
  });

  it("is listed where it stands, only as the page shows it", () => {
    expect([...textEmbedPlaces("flashcard_deck", { cards: [{ front: "F" }, { front: html("a"), explanation: line("b") }] })]).toEqual([["a", "card 2, front"], ["b", "card 2, explanation"]]);
    expect([...textEmbedPlaces("quiz", quiz)]).toEqual([["a", "question 1, its question"]]);
    expect([...textEmbedPlaces("planner_task", opened({ description: line("left") }))]).toEqual([]);
  });

  it("goes in the person's own notes of a school task", () => {
    const placed = insertOperationReference("planner_task", opened({ source: { provider: "managebac" } }), reference);
    expect(singleTaskView(placed)).toMatchObject({ description: "Read", personalOverlay: { note: "[[embed:new|graph]]" } });
  });

  it("is claimed as the live room names it: the whole question or card", () => {
    const named = (typeKey: "quiz" | "flashcard_deck", content: unknown, place: object) => {
      const value = { title: "W", summary: "", tags: [], content };
      const room = new Y.Doc();
      initializeNativeArtifactDocument(room, { ...value, typeKey, schemaVersion: 1 });
      const held = nativeArtifactProjection(room, 1)!;
      return roomRegionNames(room, typeKey, { ...held, content: insertOperationReference(typeKey, held.content, reference, place) } as never, 1);
    };
    expect(named("quiz", quiz, { item: "2" })).toContain("q2");
    expect(named("flashcard_deck", { cards: [{ id: "c1", variant: "basic", front: "F", back: "B" }, { id: "c2", variant: "basic", front: "F", back: "B" }] }, { item: "2" })).toContain("c2");
  });
});

it("reads words full of openings that never close at once, so nobody can freeze the page of whoever opens them", () => {
  const started = performance.now();
  for (const opening of ["[[embed:", "[[embed:a|"]) expect(textEmbeds(opening.repeat(60_000))).toEqual([]);
  expect(performance.now() - started).toBeLessThan(1_000);
  expect(textEmbeds("[[embed:[[embed:one|two]]")).toEqual([{ embedId: "one", workId: "two" }]);
});

it("gives a public link the place of an embedded artifact, and nothing about it", () => {
  const content = {
    nodes: [{ id: "n", type: "embed", x: 4, semanticLabel: "Private diary", content: { embedId: "e", label: "Private diary", sourceArtifactId: "source" } }, { id: "m", type: "note", semanticLabel: "Note", content: { text: "Mine" } }],
    slides: [{ title: "Ours", objects: [{ id: "o", type: "embed", altText: "Private diary", sourceBinding: { artifactId: "source" }, content: {} }, { id: "d", type: "embed", altText: "How it flows", content: { diagram: { code: "a" } } }] }],
    blocks: [{ id: "b", text: "Before", reference: { embedId: "e", label: "Private diary", stack: [{ embedId: "f", sourceArtifactId: "source" }] } }],
    questions: [{ prompt: "Why?\n\n[[embed:e|source]]" }],
  };
  const given = withoutEmbedded(content);
  expect(JSON.stringify(given)).not.toMatch(/diary|source|\[\[/);
  expect(given.nodes).toEqual([{ id: "n", type: "embed", x: 4, content: { embedId: "e" } }, content.nodes[1]]);
  expect(given.slides[0]!.objects[1]).toEqual(content.slides[0]!.objects[1]);
});

it("never writes an embedded artifact's name into a slide or a board, whose readers may not be able to open it", () => {
  const reference = { embedId: "e", placementOperationId: "op", containerRegionId: "r", containerId: "host", sourceArtifactId: "source", displayPreferences: { sourceWorkType: "sheets" } };
  const deck = insertOperationReference("presentation", { slides: [{ id: "s", title: "One", objects: [{ id: "full", type: "shape", x: 0, y: 0, width: 1000, height: 562, content: {} }] }] }, reference) as { slides: Array<{ title: string; objects: Array<{ altText?: string; content: { label?: string } }> }> };
  expect(deck.slides).toHaveLength(2);
  expect(deck.slides[1]).toMatchObject({ title: "Slide 2", objects: [{ altText: "Embedded artifact", content: { label: "Embedded artifact" } }] });
});
