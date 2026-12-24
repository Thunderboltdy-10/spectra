import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArtifactLiveValue } from "../collaboration/artifact-yjs-model";
import {
  beatsDuration,
  documentStage,
  performanceBeats,
  performancePatches,
  type AiPerformance,
} from "../collaboration/performance";
import { PerformanceStage, isRunPerforming } from "../collaboration/performance-stage";
import { editBlocks } from "../collaboration/room-blocks";
import type { DocumentStage } from "../collaboration/types";
import { beatsAtSpeed } from "../collaboration/work-speed";
import { writtenParagraphId } from "../lenses/written-block-ids";

const base: ArtifactLiveValue = {
  title: "Notes",
  tags: [],
  content: {
    blocks: [
      { id: "b1", type: "paragraph", text: "The mitochondria makes energy." },
      { id: "b2", type: "paragraph", text: "Untouched." },
    ],
  },
};
const desired: ArtifactLiveValue = {
  ...base,
  content: {
    blocks: [
      { id: "b1", type: "paragraph", text: "The mitochondrion makes ATP." },
      { id: "b2", type: "paragraph", text: "Untouched." },
    ],
  },
};

function performance(startAt: number, id = "op-1"): AiPerformance {
  const { before, after } = performancePatches(base, desired);
  return {
    v: 1,
    id,
    runId: "run",
    operationId: id,
    artifactId: "artifact",
    typeKey: "document" as AiPerformance["typeKey"],
    actor: { clientId: "ai-1", kind: "ai", name: "Ada's AI", ownerAccountId: "acc" },
    regionIds: ["block:b1"],
    startAt,
    estimateMs: 4_000,
    seed: 11,
    tempo: 1,
    before,
    after,
  };
}

afterEach(() => vi.useRealTimers());

describe("AI performances", () => {
  it("tracks queued playback by run and releases it on completion or teardown", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const stage = new PerformanceStage(() => desired, () => undefined);
    const pending = { ...performance(11_000), runId: "queued-follow-run" };
    stage.ingest([pending]);
    expect(isRunPerforming(pending.runId)).toBe(true);
    expect(isRunPerforming("another-run")).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(isRunPerforming(pending.runId)).toBe(false);
    stage.ingest([{ ...performance(31_000, "op-next"), runId: pending.runId }]);
    expect(isRunPerforming(pending.runId)).toBe(true);
    stage.destroy();
    expect(isRunPerforming(pending.runId)).toBe(false);
  });
  it("send only the changed text and rebuild both sides from either copy", () => {
    const { before, after } = performancePatches(base, desired);
    expect(after).toEqual([{ path: "/content/blocks/0/text", value: "The mitochondrion makes ATP." }]);
    expect(before).toEqual([{ path: "/content/blocks/0/text", value: "The mitochondria makes energy." }]);
    // The same hand whether the commit has landed or not.
    const fromBase = performanceBeats(performance(0), base);
    const fromCommitted = performanceBeats(performance(0), desired);
    expect(fromCommitted).toEqual(fromBase);
    expect(beatsDuration(fromBase)).toBeGreaterThan(400);
  });

  it("plays on a viewer over the committed value and settles", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const shown: Array<Record<string, unknown> | undefined> = [];
    const stage = new PerformanceStage(
      () => desired,
      () => shown.push(stage.presence().get("ai-1")),
    );
    stage.ingest([performance(10_000)]);
    const first = shown[0]!;
    // Before the hand has typed, the overlay still shows the old words over
    // the already committed value.
    const patches = first.previewPatches as Array<{ path: string; value: unknown }>;
    expect(patches).toEqual([{ path: "/content/blocks/0/text", value: "The mitochondria makes energy." }]);
    expect(first.actorKind).toBe("ai");
    vi.advanceTimersByTime(20_000);
    expect(shown.some((record) => (record?.selection as { collapsed?: boolean } | null)?.collapsed === false)).toBe(true);
    expect(stage.presence().size).toBe(0);
    // Repeats of the same performance are not replayed.
    const count = shown.length;
    stage.ingest([performance(10_000)]);
    expect(shown.length).toBe(count);
  });

  it("joins a performance under way at the right beat and skips one long over", () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const shown: unknown[] = [];
    const stage = new PerformanceStage(() => desired, () => shown.push(1));
    stage.ingest([performance(10_000, "old")]);
    expect(shown.length).toBe(0);
    stage.ingest([performance(100_000 - 900, "late")]);
    const beats = performanceBeats(performance(0), desired);
    expect(shown.length).toBe(1);
    // It did not start from the first beat.
    const total = beatsDuration(beats);
    vi.advanceTimersByTime(total);
    expect(shown.length).toBeLessThan(beats.length + 1);
    stage.destroy();
  });
  it("never says Done for an edit that did not land", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const words: unknown[] = [];
    const stage = new PerformanceStage(
      () => base,
      () => words.push((stage.presence().get("ai-1")?.interactionState as { lifecycle?: string } | undefined)?.lifecycle),
    );
    stage.ingest([performance(10_000)]);
    vi.advanceTimersByTime(20_000);
    expect(words.length).toBeGreaterThan(0);
    expect(words).not.toContain("settled");
    expect(stage.presence().size).toBe(0);
  });

  it("lets go of a withdrawn edit mid-gesture", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const stage = new PerformanceStage(() => desired, () => undefined);
    stage.ingest([performance(10_000)]);
    vi.advanceTimersByTime(200);
    expect(stage.isPerforming("ai-1")).toBe(true);
    stage.ingest([{ ...performance(10_000), withdrawn: true }]);
    expect(stage.isPerforming("ai-1")).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(stage.isPerforming("ai-1")).toBe(false);
  });
});

describe("the document stage a viewer draws while the AI writes", () => {
  const reference = { embedId: "embed-1", sourceArtifactId: "work-diagram", blockId: "e1", label: "Membrane diagram" };
  const start: ArtifactLiveValue = {
    title: "Notes",
    tags: [],
    content: { blocks: [{ id: "b1", type: "paragraph", text: "Transport." }, { id: "h1", type: "paragraph", text: "A person's line." }] },
  };
  const end: ArtifactLiveValue = {
    ...start,
    content: {
      blocks: [
        { id: "b1", type: "paragraph", text: "Transport across membranes." },
        { id: "e1", type: "paragraph", text: reference.label, reference },
        { id: "b3", type: "paragraph", text: "Osmosis moves water." },
        { id: "h1", type: "paragraph", text: "A person's line." },
      ],
    },
  };
  const played = (): { perf: AiPerformance; beats: ReturnType<typeof performanceBeats> } => {
    const { before, after } = performancePatches(start, end);
    const perf: AiPerformance = { ...performance(0), before, after };
    return { perf, beats: performanceBeats(perf, end) };
  };

  it("hides what is not reached, opens the carried artifact's place, and never touches a person's block", () => {
    const { perf, beats } = played();
    const lift = beats.findIndex((beat) => beat.carry?.phase === "lift");
    const drop = beats.findIndex((beat) => beat.carry?.phase === "drop");
    expect(lift).toBeGreaterThanOrEqual(0);
    const lifting = documentStage(perf, beats, lift, start)!;
    expect(lifting.blocks).toContainEqual({ id: "e1", state: "arriving" });
    expect(lifting.blocks).toContainEqual({ id: "b3", state: "pending" });
    expect(lifting.blocks.some((block) => block.id === "h1")).toBe(false);
    expect(lifting.carry).toMatchObject({ workId: "work-diagram", phase: "lift" });
    expect(lifting.carry?.flightMs).toBe(beats.slice(lift + 1, drop + 1).reduce((sum, beat) => sum + beat.delayMs, 0));
    expect(documentStage(perf, beats, drop, start)!.blocks).toContainEqual({ id: "e1", state: "placed" });
    // What it has written stays said to the end: the room may not have it yet.
    const last = documentStage(perf, beats, beats.length - 1, start)!;
    expect(last.blocks).toContainEqual({ id: "b1", state: "writing", text: "Transport across membranes.", from: "Transport.", to: "Transport across membranes." });
    expect(last.blocks.some((block) => block.id === "h1" || block.id === "e1")).toBe(false);
  });

  it("draws a block mid-write as written so far", () => {
    const { perf, beats } = played();
    const writing = beats.findIndex((beat) => {
      const text = (beat.value.content as { blocks: { id: string; text: string }[] }).blocks.find((block) => block.id === "b3")?.text;
      return typeof text === "string" && text.length > 0 && text !== "Osmosis moves water.";
    });
    expect(writing).toBeGreaterThan(0);
    const stage = documentStage(perf, beats, writing, start)!;
    const block = stage.blocks.find((entry) => entry.id === "b3");
    expect(block?.state).toBe("writing");
    expect(block && "text" in block && "Osmosis moves water.".startsWith(block.text)).toBe(true);
  });
});

describe("an edit in a Word file, whose new paragraphs get the file's own ids", () => {
  const blocks = (...list: Array<[string, string]>): ArtifactLiveValue => ({
    title: "Biology IA",
    tags: [],
    content: { blocks: list.map(([id, text]) => ({ id, type: "paragraph", text })) },
  });
  const start = blocks(["docx:paragraph:00000001", "The rate goes up."], ["docx:paragraph:00000002", "The baths lost heat."]);
  const written = "I would use a colorimeter instead of judging the colour by eye.";
  const end = blocks(
    ["docx:paragraph:00000001", "The rate rises to 40 degrees and then falls."],
    ["docx:paragraph:00000002", "The baths lost heat."],
    ["block-new", written],
  );
  const inFile = writtenParagraphId("block-new");
  const saved = blocks(
    ["docx:paragraph:00000001", "The rate rises to 40 degrees and then falls."],
    ["docx:paragraph:00000002", "The baths lost heat."],
    [inFile, written],
  );
  const edit = (): AiPerformance => ({ ...performance(10_000), ...performancePatches(start, end) });
  type Shown = { stage?: DocumentStage; path?: string; act?: { kind: string; point?: { offset: number } }; lifecycle?: string };
  const play = (room: () => ArtifactLiveValue, ms: number, during?: (shown: Shown[]) => void) => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const shown: Shown[] = [];
    const stage = new PerformanceStage(room, () => {
      const record = stage.presence().get("ai-1");
      const state = record?.interactionState as { act?: Shown["act"]; lifecycle?: string; target?: { path?: string } } | undefined;
      shown.push({ stage: record?.documentStage as DocumentStage | undefined, path: state?.target?.path, act: state?.act, lifecycle: state?.lifecycle });
    }, undefined, () => "fast");
    stage.ingest([edit()]);
    during?.(shown);
    vi.advanceTimersByTime(ms);
    return { shown, stage };
  };
  const textOf = (shown: Shown | undefined, id: string) => {
    const block = shown?.stage?.blocks.find((entry) => entry.id === id);
    return block?.state === "writing" ? block.text : block?.state;
  };

  it("changes the words already there first, and keeps them until the room has them", () => {
    const { shown } = play(() => start, 3_000);
    const finished = shown.findIndex((entry) => textOf(entry, "docx:paragraph:00000001") === "The rate rises to 40 degrees and then falls.");
    expect(finished).toBeGreaterThan(0);
    for (const entry of shown.slice(finished))
      expect(textOf(entry, "docx:paragraph:00000001")).toBe("The rate rises to 40 degrees and then falls.");
    // The new paragraph waits, under either name, with the hand at the end of the one before it.
    expect(textOf(shown.at(-1), "block-new")).toBe("pending");
    expect(textOf(shown.at(-1), inFile)).toBe("pending");
    expect(shown.at(-1)!.path).toContain(encodeURIComponent("docx:paragraph:00000002"));
    expect(shown.at(-1)!.act).toEqual({ kind: "caret", point: { offset: "The baths lost heat.".length } });
  });

  it("writes the new paragraph where the file put it, then lets go without waiting", () => {
    let room = start;
    const { shown, stage } = play(() => room, 0, () => {
      vi.advanceTimersByTime(2_000);
      room = saved;
    });
    vi.advanceTimersByTime(1_200);
    const steps = shown.map((entry) => textOf(entry, inFile)).filter((text): text is string => Boolean(text) && text !== "pending");
    expect(steps.length).toBeGreaterThan(3);
    // Whole words only, always a little further.
    for (const [index, text] of steps.entries()) {
      expect(written.startsWith(text)).toBe(true);
      expect(text === "" || text === written || /\s$|[.,]$/.test(text)).toBe(true);
      if (index) expect(text.length).toBeGreaterThanOrEqual(steps[index - 1]!.length);
    }
    expect(steps.at(-1)).toBe(written);
    expect(shown.some((entry) => entry.path?.includes(encodeURIComponent(inFile)) && entry.act?.kind !== "caret")).toBe(true);
    expect(shown.some((entry) => entry.lifecycle === "settled")).toBe(true);
    expect(stage.presence().size).toBe(0);
  });

  it("has landed whatever anyone else writes in the document meanwhile", () => {
    const busy = (value: ArtifactLiveValue): ArtifactLiveValue => ({
      ...value,
      content: { blocks: [...(value.content as { blocks: unknown[] }).blocks, { id: "docx:paragraph:00000009", type: "paragraph", text: "Ben is typing" }] },
    });
    const { shown, stage } = play(() => busy(saved), 2_500);
    expect(shown.some((entry) => entry.lifecycle === "settled")).toBe(true);
    expect(stage.presence().size).toBe(0);
  });
});

describe("what an edit changes in a document", () => {
  const table = { id: "t1", type: "table", text: "Temperature", rows: 2, style: undefined };
  const value = (...blocks: unknown[]): ArtifactLiveValue => ({ title: "IA", tags: [], content: { blocks } });

  it("is judged by what the blocks hold, not by how they are written out", () => {
    const edit = editBlocks(
      value(table, { id: "b1", type: "paragraph", text: "Old" }),
      value({ rows: 2, text: "Temperature", type: "table", id: "t1" }, { id: "b1", type: "paragraph", text: "New" }, { id: "b2", type: "paragraph", text: "Added" }),
    );
    expect([...edit.changed.keys()]).toEqual(["b1"]);
    expect([...edit.added.keys()]).toEqual(["b2"]);
    expect(edit.removed.size).toBe(0);
  });
});

describe("the pace of writing in a document", () => {
  const long = (words: number) => Array.from({ length: words }, (_, index) => (index % 9 === 8 ? "enzyme." : "heat")).join(" ");
  const paceOf = (words: number) => {
    const from: ArtifactLiveValue = { title: "Notes", tags: [], content: { blocks: [{ id: "b1", type: "paragraph", text: "" }] } };
    const to: ArtifactLiveValue = { ...from, content: { blocks: [{ id: "b1", type: "paragraph", text: long(words) }] } };
    const beats = beatsAtSpeed(performanceBeats({ ...performance(0), ...performancePatches(from, to) }, to), "fast", "document");
    return { ms: beatsDuration(beats), beats };
  };

  it("is quick for a line, steady for a paragraph and never over six seconds", () => {
    expect(paceOf(10).ms).toBeLessThan(450);
    expect(paceOf(100).ms).toBeGreaterThan(1_000);
    expect(paceOf(100).ms).toBeLessThan(2_300);
    expect(paceOf(2_000).ms).toBeLessThanOrEqual(6_100);
    expect(paceOf(2_000).ms).toBeGreaterThan(5_000);
  });

  it("draws at most twenty times a second", () => {
    const { beats, ms } = paceOf(100);
    expect(beats.length).toBeLessThanOrEqual(ms / 50 + 6);
  });
});
