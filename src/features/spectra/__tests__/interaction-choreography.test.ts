import { describe, expect, it } from "vitest";
import { buildArtifactLivePreviewBeats } from "../collaboration/interaction-choreography";
import { beatsAtSpeed } from "../collaboration/work-speed";

describe("buildArtifactLivePreviewBeats", () => {
  it("types a slide's new title once, on the slide, though the slide's name repeats it", () => {
    const deck = (title: string) => ({ title: "Deck", tags: [], content: { slides: [{ id: "s1", title, objects: [{ id: "o1", type: "text", text: title }] }] } });
    const beats = buildArtifactLivePreviewBeats(deck("Why cells respire"), deck("Cells need ATP"));
    expect(beats.some((beat) => beat.focusPath?.endsWith("/objects/0/text"))).toBe(true);
    expect(beats.some((beat) => beat.focusPath?.endsWith("/slides/0/title"))).toBe(false);
    expect(beats.at(-1)?.value.content).toEqual(deck("Cells need ATP").content);
  });

  it("gives each place of an edit time to be seen at the fast speed, even when the text keeps its length", () => {
    const line = (id: string, text: string) => ({ id, type: "paragraph", text });
    const work = (...texts: string[]) => ({ title: "Lab", tags: [], content: { blocks: texts.map((text, index) => line(`b${index}`, text)) } });
    const ms = (before: ReturnType<typeof work>, after: ReturnType<typeof work>) =>
      beatsAtSpeed(buildArtifactLivePreviewBeats(before, after), "fast").reduce((sum, beat) => sum + beat.delayMs, 0);
    const one = ms(work("The cat sat here.", "Two.", "Three."), work("The dog sat here.", "Two.", "Three."));
    const three = ms(work("The cat sat here.", "The sky was grey.", "It rained all day."), work("The dog sat here.", "The sky was blue.", "It snowed all day."));
    expect(one).toBeLessThan(600);
    expect(three).toBeGreaterThan(1_000);
    expect(three).toBeLessThan(2_700);
  });

  it("works down the page: a line above a new block is rewritten before the block is made", () => {
    const line = (id: string, text: string) => ({ id, type: "paragraph", text });
    const before = { title: "Lab", tags: [], content: { blocks: [line("a", "g was 9.72 m/s."), line("b", "Uncertainty."), line("c", "It could of been air.")] } };
    const after = { ...before, content: { blocks: [line("a", "g was 9.72 m/s²."), line("b", "Uncertainty."), line("new", "Raw data"), line("c", "It could have been air.")] } };
    const beats = buildArtifactLivePreviewBeats(before, after);
    const first = (index: number) => beats.findIndex((beat) => beat.focusPath?.startsWith(`/blocks/${index}`) || beat.focusPath?.startsWith(`/content/blocks/${index}`));
    expect(first(0)).toBeGreaterThanOrEqual(0);
    expect(first(0)).toBeLessThan(first(2));
    expect(first(2)).toBeLessThan(first(3));
    expect(beats.at(-1)?.value.content).toEqual(after.content);
  });

  it("choreographs dropdown changes as open → highlight → commit → close", () => {
    const before = {
      title: "Task",
      tags: [],
      content: { status: "todo", priority: "medium", description: "Study" },
    };
    const after = {
      ...before,
      content: { ...before.content, status: "doing" },
    };
    const beats = buildArtifactLivePreviewBeats(before, after);
    expect(beats.length).toBeGreaterThan(4);
    expect(beats.some((beat) => beat.menu?.open === true)).toBe(true);
    expect(
      beats.some(
        (beat) => beat.menu?.open === true && beat.menu.highlighted === "doing",
      ),
    ).toBe(true);
    expect(beats.some((beat) => beat.menu === null)).toBe(true);
    expect(beats.at(-1)?.value.content).toEqual(after.content);
    expect(beats.every((beat) => beat.delayMs >= 70)).toBe(true);
  });

  it("approaches a text field, selects the line, then rewrites in place", () => {
    const before = {
      title: "Notes",
      tags: [],
      content: {
        blocks: [{ id: "b1", type: "paragraph", text: "Old line of notes." }],
      },
    };
    const after = {
      ...before,
      content: {
        blocks: [
          {
            id: "b1",
            type: "paragraph",
            text: "A clearer rewritten line of notes.",
          },
        ],
      },
    };
    const beats = buildArtifactLivePreviewBeats(before, after);
    expect(beats[0]?.interaction?.kind).toBe("pointer");
    // The changed words go first: selected, or backspaced when short.
    expect(
      beats.some(
        (beat) => typeof beat.selectionEnd === "number" || beat.previewGesture === "erasing",
      ),
    ).toBe(true);
    expect(beats.some((beat) => beat.previewGesture === "typing")).toBe(true);
    expect(
      beats.some(
        (beat) =>
          beat.previewGesture === "typing" &&
          typeof beat.caretOffset === "number",
      ),
    ).toBe(true);
    expect(beats.length).toBeGreaterThan(6);
    const typingBeats = beats.filter(
      (beat) =>
        beat.previewGesture === "typing" &&
        typeof beat.caretOffset === "number",
    );
    expect(typingBeats.length).toBeGreaterThanOrEqual(4);
    // A human rhythm: no two typing gaps need be equal, none is a fixed tick.
    expect(new Set(typingBeats.map((beat) => beat.delayMs)).size).toBeGreaterThan(typingBeats.length / 2);
    expect(beats.at(-1)?.value).toEqual(after);
  });

  it("scopes multiline list rewrites to the changed bullet line", () => {
    const before = {
      title: "Notes",
      tags: [],
      content: {
        blocks: [
          {
            id: "b23",
            type: "list",
            text: "Keep me\nAlso keep me\nRewrite this bullet only.",
          },
        ],
      },
    };
    const after = {
      ...before,
      content: {
        blocks: [
          {
            id: "b23",
            type: "list",
            text: "Keep me\nAlso keep me\nRewrite this bullet with LINE-SCOPE.",
          },
        ],
      },
    };
    const beats = buildArtifactLivePreviewBeats(before, after);
    const typing = beats.filter((beat) => beat.previewGesture === "typing");
    expect(typing.length).toBeGreaterThan(3);
    expect(typing.every((beat) => beat.lineIndex === 2)).toBe(true);
    expect(
      typing.every((beat) => {
        const text = (beat.value.content as { blocks: Array<{ text: string }> })
          .blocks[0]?.text;
        return text?.startsWith("Keep me\nAlso keep me\n");
      }),
    ).toBe(true);
    expect(
      beats.some(
        (beat) =>
          typeof beat.selectionEnd === "number" &&
          beat.lineIndex === 2 &&
          // Only the changed word, not the whole bullet.
          beat.selectionStart === "Rewrite this bullet ".length &&
          beat.selectionEnd === "Rewrite this bullet only".length,
      ),
    ).toBe(true);
  });

  it("streams canvas moves and resizes as one sequential native gesture", () => {
    const before = {
      title: "Board",
      tags: [],
      content: {
        nodes: [
          {
            id: "card-1",
            type: "card",
            x: 120,
            y: 260,
            width: 260,
            height: 300,
            content: { header: "Competitive", body: "Old body" },
          },
        ],
      },
    };
    const after = {
      ...before,
      content: {
        nodes: [
          {
            ...before.content.nodes[0],
            x: 168,
            y: 284,
            width: 308,
            height: 340,
          },
        ],
      },
    };

    const beats = buildArtifactLivePreviewBeats(before, after);
    const dragging = beats.filter(
      (beat) => beat.interaction?.kind === "dragging",
    );
    const resizing = beats.filter(
      (beat) => beat.interaction?.kind === "resizing",
    );

    expect(dragging.map((beat) => beat.gesturePhase)).toEqual([
      "start",
      "move",
      "move",
      "move",
      "move",
      "move",
      "release",
    ]);
    expect(resizing.map((beat) => beat.gesturePhase)).toEqual([
      "start",
      "move",
      "move",
      "move",
      "move",
      "move",
      "release",
    ]);
    expect(resizing.every((beat) => beat.focusPart === "handle:se")).toBe(true);
    expect(beats.at(-1)?.value).toEqual(after);
  });

  it("clears a slide's old boxes away before others take their room", () => {
    const box = (id: string, x: number, width: number, text: string) => ({ id, x, y: 40, width, height: 60, content: text });
    const deck = (objects: unknown[]) => ({ title: "Deck", tags: [], content: { slides: [{ id: "s1", objects }] } });
    const before = deck([box("a", 0, 20, "Geyser"), box("b", 25, 20, "Hot spring"), box("c", 50, 20, "Bursts"), box("d", 75, 20, "Steady")]);
    const after = deck([box("a", 0, 45, "Geyser: bursts"), box("b", 50, 45, "Hot spring: steady")]);
    const beats = buildArtifactLivePreviewBeats(before, after);
    const objects = beats.map((beat) => (beat.value as typeof before).content.slides[0]!.objects as Array<ReturnType<typeof box>>);
    for (const seen of objects)
      for (const [index, one] of seen.entries())
        for (const other of seen.slice(index + 1)) expect(one.x + one.width <= other.x || other.x + other.width <= one.x).toBe(true);
    expect(beats.at(-1)?.value).toEqual(after);
  });

  it("introduces a new slide before forming its nested objects and text", () => {
    const before = {
      title: "Deck",
      tags: [],
      content: {
        slides: [
          {
            id: "s1",
            layoutId: "title-only",
            title: "Opening",
            objects: [],
          },
          {
            id: "s3",
            layoutId: "statement",
            title: "Closing",
            objects: [],
          },
        ],
      },
    };
    const insertedSlide = {
      id: "s2",
      layoutId: "title-visual-text",
      title: "How inhibition changes reaction rate",
      objects: [
        {
          id: "o1",
          type: "text",
          x: 540,
          y: 180,
          width: 480,
          height: 240,
          text: "Competitive inhibition increases apparent Km.",
        },
      ],
    };
    const after = {
      ...before,
      content: {
        slides: [
          before.content.slides[0],
          insertedSlide,
          before.content.slides[1],
        ],
      },
    };

    const beats = buildArtifactLivePreviewBeats(before, after);
    const createSlideIndex = beats.findIndex(
      (beat) =>
        beat.interaction?.kind === "create" && beat.focusPath === "/slides/1",
    );
    const createObjectIndex = beats.findIndex(
      (beat) =>
        beat.interaction?.kind === "create" &&
        beat.focusPath === "/slides/1/objects/0",
    );
    const titleTypingIndex = beats.findIndex(
      (beat) =>
        beat.interaction?.kind === "typing" &&
        beat.focusPath?.endsWith("/slides/1/title"),
    );

    expect(createSlideIndex).toBeGreaterThanOrEqual(2);
    expect(createObjectIndex).toBeGreaterThan(createSlideIndex);
    expect(titleTypingIndex).toBeGreaterThan(createSlideIndex);
    expect(beats.at(-1)?.value).toEqual(after);
    expect(
      beats
        .slice(0, createSlideIndex)
        .every((beat) => beat.focusPath !== "/slides/1"),
    ).toBe(true);
  });

  it("makes new sheet cells one at a time, each typed before the next", () => {
    const sheet = (cells: Record<string, unknown>) => ({
      title: "Book",
      tags: [],
      content: { sheets: [{ id: "s1", name: "Audit", cells }] },
    });
    const before = sheet({ A1: { value: 31 }, A2: { value: 29 } });
    const after = sheet({ A1: { value: 31 }, A2: { value: 29 }, B1: { value: "First" }, A3: { formula: "=SUM(A1:A2)", value: 60 } });
    const beats = buildArtifactLivePreviewBeats(before, after, undefined, { seed: 3 });
    const cells = (index: number) => (beats[index]!.value.content as { sheets: Array<{ cells: Record<string, { value?: unknown; formula?: string }> }> }).sheets[0]!.cells;
    const firstA3 = beats.findIndex((_, index) => "A3" in cells(index));
    const typedB1 = beats.findIndex((_, index) => cells(index).B1?.value === "First");
    // B1 is clicked, made empty, then typed; A3 does not exist until B1 is done.
    expect(beats[0]!.focusPath).toBe("/sheets/0/cells/B1");
    expect(cells(1).B1?.value).toBe("");
    expect(typedB1).toBeGreaterThan(1);
    expect(firstA3).toBeGreaterThan(typedB1);
    expect(beats.some((beat, index) => index > firstA3 && beat.focusPath === "/content/sheets/0/cells/A3/formula")).toBe(true);
    expect(cells(firstA3).A3?.value).toBeUndefined();
    expect(beats.at(-1)!.value).toEqual(after);
  });

  it("prepends an IR pointer beat when the capability names a target", () => {
    const before = {
      title: "Board",
      tags: [],
      content: {
        nodes: [
          {
            id: "card-1",
            type: "card",
            x: 120,
            y: 260,
            width: 260,
            height: 300,
            content: { header: "Competitive", body: "Old body" },
          },
        ],
      },
    };
    const after = {
      ...before,
      content: {
        nodes: [
          {
            ...before.content.nodes[0],
            x: 168,
            y: 284,
          },
        ],
      },
    };
    const beats = buildArtifactLivePreviewBeats(before, after, {
      target: "canvas.card",
      region: "card-1",
    });
    expect(beats[0]?.interaction?.kind).toBe("pointer");
    expect(beats[0]?.interaction?.targetId).toBe("card-1");
    expect(beats.some((beat) => beat.interaction?.kind === "dragging")).toBe(
      true,
    );
  });
});

describe("placing an artifact into a page", () => {
  const reference = { embedId: "embed-1", sourceArtifactId: "work-diagram", blockId: "e1", label: "Cell membrane diagram" };
  const before = {
    title: "Notes",
    tags: [],
    content: {
      blocks: [
        { id: "b1", type: "paragraph", text: "Transport across the membrane." },
        { id: "b2", type: "paragraph", text: "Osmosis is passive." },
      ],
    },
  };
  const after = {
    ...before,
    content: {
      blocks: [
        before.content.blocks[0],
        { id: "e1", type: "paragraph", text: reference.label, reference },
        before.content.blocks[1],
      ],
    },
  };

  it("carries the artifact to its seam and sets it down whole, never typing its identity", () => {
    const beats = buildArtifactLivePreviewBeats(before, after);
    const carry = beats.filter((beat) => beat.carry);
    expect(carry.map((beat) => beat.carry?.phase)).toEqual(["lift", "fly", "drop"]);
    expect(carry.every((beat) => beat.carry?.workId === "work-diagram" && beat.carry.blockId === "e1")).toBe(true);
    expect(carry[0]?.carry?.seamBlockId).toBe("b1");
    expect(carry[0]?.interaction?.kind).toBe("dragging");
    expect(carry[0]?.focusPath).toContain("id:b1");
    expect(carry[2]?.focusPath).toContain("id:e1");
    // Until the drop the page holds no trace of the embed; then it holds all of it.
    const blocksOf = (beat: (typeof beats)[number]) => (beat.value.content as { blocks: { id: string; reference?: unknown }[] }).blocks;
    expect(blocksOf(carry[0]!).some((block) => block.id === "e1")).toBe(false);
    expect(blocksOf(carry[2]!).find((block) => block.id === "e1")?.reference).toEqual(reference);
    expect(beats.some((beat) => beat.previewGesture === "typing" && beat.focusPath?.includes("e1"))).toBe(false);
    expect(beats.at(-1)?.value).toEqual(after);
  });
});

describe("writing a new document", () => {
  const placeholder = {
    title: "Untitled",
    tags: [],
    content: { blocks: [{ id: "intro", type: "paragraph", text: "Start writing here." }], outline: [] },
  };
  const paragraph = (index: number) =>
    `Session ${index} works through one idea with a worked example, then a short question to check it before moving on.`;
  const written = {
    title: "SHM: three sessions before Thursday",
    tags: [],
    content: {
      blocks: [
        { id: "h1", type: "heading", level: 2, text: "Session 1 · What SHM is" },
        { id: "p1", type: "paragraph", text: paragraph(1) },
        { id: "eq", type: "equation", latex: "a = -\\omega^2 x" },
        { id: "h2", type: "heading", level: 2, text: "Session 2 · Energy" },
        { id: "p2", type: "paragraph", text: paragraph(2) },
        { id: "h3", type: "heading", level: 2, text: "Session 3 · Graphs and the test" },
        { id: "p3", type: "paragraph", text: paragraph(3) },
      ],
      outline: [],
    },
  };
  const beats = buildArtifactLivePreviewBeats(placeholder, written, undefined, { seed: 11 });
  const blocksOf = (beat: (typeof beats)[number]) =>
    (beat.value.content as { blocks: Array<{ id: string; text?: string; latex?: string }> }).blocks;

  it("clears the placeholder first, so it never sits under the new artifact", () => {
    const firstNew = beats.findIndex((beat) => blocksOf(beat).some((block) => block.id === "h1"));
    expect(firstNew).toBeGreaterThan(0);
    expect(blocksOf(beats[firstNew]!).some((block) => block.id === "intro")).toBe(false);
    expect(beats.some((beat) => beat.focusPath?.endsWith("/id") && beat.previewGesture === "typing")).toBe(false);
    expect(beats.at(-1)!.value).toEqual(written);
  });

  it("writes each block in full before the next exists, so nothing waits empty ahead of the caret", () => {
    for (const beat of beats) {
      const blocks = blocksOf(beat);
      const target = new Map(written.content.blocks.map((block) => [block.id, block]));
      // Only the last block on the page may be unfinished.
      blocks.slice(0, -1).forEach((block) => {
        const done = target.get(block.id);
        if (done) expect(block).toEqual(done);
      });
    }
  });

  it("goes from block to block with a key, not a trip back to the page", () => {
    const creates = beats.filter((beat) => beat.interaction?.kind === "create");
    expect(creates).toHaveLength(written.content.blocks.length);
    const approaches = beats.filter((beat) => beat.interaction?.kind === "pointer" && beat.focusPath === "/blocks");
    expect(approaches.length).toBeLessThanOrEqual(1);
    // After a new block is made, the very next beat types into it.
    for (const [index, beat] of beats.entries()) {
      if (beat.interaction?.kind !== "create" || index === beats.length - 1) continue;
      expect(beats[index + 1]!.previewGesture).toBe("typing");
    }
  });

  it("is quick: a short plan is written in seconds", () => {
    const total = beats.reduce((sum, beat) => sum + beat.delayMs, 0);
    expect(total).toBeLessThan(9_000);
  });

  it("never shows half of an equation", () => {
    const partial = beats
      .map((beat) => blocksOf(beat).find((block) => block.id === "eq")?.latex)
      .filter((latex): latex is string => typeof latex === "string" && latex.length > 0);
    const full = "a = -\\omega^2 x";
    // Every frame stops between tokens, never inside a command.
    expect(partial.every((latex) => full.startsWith(latex) && (latex === full || /\s/.test(full[latex.length]!) || /\s$/.test(latex)))).toBe(true);
    expect(partial).toContain(full);
  });
});
