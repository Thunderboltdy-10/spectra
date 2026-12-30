import { describe, expect, it, vi } from "vitest";
import {
  SUMMARY_MARKER,
  MAIN_CHAT,
  compactionCut,
  createCompactor,
  estimateTokens,
  threadFold,
  threadRoom,
  threadFoldTranscript,
} from "../compaction";
import { ALREADY_READ_RESULT, UNCHANGED_RESULT, type ModelCaller } from "../loop";
import { authorNew } from "../authoring";
import { MemoryBackend } from "../memory-backend";
import { DEFAULT_PERMISSION_PREFS } from "../permissions";
import { SPECTRA_SYSTEM_PROMPT, buildSystemPrompt, environmentBlock } from "../prompt";
import { runHarness, type HarnessEvent, type RunCheckpoint } from "../run";
import type { HarnessMessage, ModelTurn } from "../types";

describe("compaction", () => {
  const big = (n: number): HarnessMessage[] =>
    Array.from({ length: n }, (_, i) =>
      i % 3 === 0
        ? ({ role: "user", content: `request ${i} ${"x".repeat(700)}` } as HarnessMessage)
        : i % 3 === 1
          ? ({ role: "assistant", content: "", tool_calls: [{ id: `c${i}`, type: "function", function: { name: "read_artifact", arguments: "{}" } }] } as HarnessMessage)
          : ({ role: "tool", tool_call_id: `c${i - 1}`, content: "y".repeat(700) } as HarnessMessage),
    );

  it("never starts the verbatim tail on a tool result and keeps the last request", () => {
    const messages = big(30);
    for (const keep of [50, 300, 900, 2_000]) {
      const cut = compactionCut(messages, keep);
      expect(messages[cut]?.role).not.toBe("tool");
      expect(cut).toBeLessThanOrEqual(27);
    }
  });

  it("summarises older turns past 80% of the window and keeps recent turns verbatim", async () => {
    const messages = big(30);
    const tokens = estimateTokens(messages);
    const summarise = vi.fn(async (_input: { transcript: string; signal: AbortSignal }) => "## What the user wants\nStuff");
    const compact = createCompactor({ contextWindow: Math.floor(tokens / 0.85), summarise });
    const result = await compact({ system: { role: "system", content: "s" }, messages, signal: new AbortController().signal });
    expect(result).not.toBeNull();
    expect(result!.messages[0]).toEqual({ role: "user", content: `${SUMMARY_MARKER}\n## What the user wants\nStuff` });
    expect(result!.messages.at(-1)).toBe(messages.at(-1));
    expect(result!.messages.length).toBeLessThan(messages.length);
    expect(summarise.mock.calls[0]![0].transcript).toMatch(/USER: request 0/);
    const quiet = createCompactor({ contextWindow: tokens * 4, summarise });
    expect(await quiet({ system: { role: "system", content: "s" }, messages, signal: new AbortController().signal })).toBeNull();
  });
});

describe("compaction of one long run", () => {
  const work = (from: number, count: number, chars = 700): HarnessMessage[] =>
    Array.from({ length: count }, (_, step) => [
      { role: "assistant", content: "", tool_calls: [{ id: `c${from + step}`, type: "function", function: { name: "read_artifact", arguments: "{}" } }] } as HarnessMessage,
      { role: "tool", tool_call_id: `c${from + step}`, content: "y".repeat(chars) } as HarnessMessage,
    ]).flat();

  it("summarises the older work after the request, and keeps the request word for word", async () => {
    const request: HarnessMessage = { role: "user", content: "Read my whole passport" };
    const note: HarnessMessage = { role: "user", content: "[Spectra] The files you opened:" };
    const messages = [request, ...work(0, 20), note, ...work(20, 20)];
    const summarise = vi.fn(async (_input: { transcript: string; signal: AbortSignal }) => "Read twenty parts");
    const result = await createCompactor({ contextWindow: Math.floor(estimateTokens(messages) / 0.85), summarise })({
      system: { role: "system", content: "s" }, messages, signal: new AbortController().signal,
    });
    expect(result!.messages[1]).toBe(request);
    expect(result!.messages[2]!.role).toBe("assistant");
    expect(result!.messages.at(-1)).toBe(messages.at(-1));
    expect(result!.messages.length).toBeLessThan(messages.length / 2);
    expect(summarise.mock.calls[0]![0].transcript).not.toContain("Read my whole passport");
  });

  it("doesn't pay for a failed summary again until there is more to summarise", async () => {
    const messages: HarnessMessage[] = [{ role: "user", content: "go" }, ...work(0, 40)];
    const summarise = vi.fn(async () => "");
    const compact = createCompactor({ contextWindow: Math.floor(estimateTokens(messages) / 0.85), summarise });
    const ask = (all: HarnessMessage[]) => compact({ system: { role: "system", content: "s" }, messages: all, signal: new AbortController().signal });
    await ask(messages);
    await ask([...messages, ...work(40, 1)]);
    expect(summarise).toHaveBeenCalledTimes(1);
    await ask([...messages, ...work(40, 8)]);
    expect(summarise).toHaveBeenCalledTimes(2);
  });

  it("stays under the length a provider charges double for, and looks a window up only when it may matter", async () => {
    const contextWindow = vi.fn(async () => 1_050_000);
    const summarise = vi.fn(async () => "notes");
    const compact = createCompactor({ contextWindow, summarise });
    const ask = (messages: HarnessMessage[]) => compact({ system: { role: "system", content: "s" }, messages, signal: new AbortController().signal });
    expect(await ask([{ role: "user", content: "go" }, ...work(0, 3)])).toBeNull();
    expect(contextWindow).not.toHaveBeenCalled();
    expect(await ask([{ role: "user", content: "go" }, ...work(0, 10, 80_000)])).toBeNull();
    expect(await ask([{ role: "user", content: "go" }, ...work(0, 12, 80_000)])).not.toBeNull();
  });
});

describe("thread notes", () => {
  const talk = (count: number, chars: number) =>
    Array.from({ length: count }, (_, index) => ({
      role: (index % 2 ? "assistant" : "user") as "user" | "assistant",
      content: `turn ${index} ${"w".repeat(chars)}`,
      createdAt: 100 + index,
      runId: `r${Math.floor(index / 2)}`,
    }));

  it("never fold a thread for how many messages it has", () => {
    expect(threadFold(talk(1_000, 100), threadRoom(200_000))).toBeNull();
    expect(threadFold(talk(60, 100), MAIN_CHAT)).toBeNull();
  });

  it("fold an ordinary thread near the limit of the model that answers", () => {
    const messages = talk(100, 6_500);
    expect(threadFold(messages, threadRoom(1_000_000))).toBeNull();
    const fold = threadFold(messages, threadRoom(200_000))!;
    expect(fold.older.length % 2).toBe(0);
    const kept = messages.slice(fold.older.length);
    expect(estimateTokens(kept)).toBeLessThanOrEqual(threadRoom(200_000).keep);
    expect(estimateTokens(kept)).toBeGreaterThan(threadRoom(200_000).keep * 0.7);
  });

  it("keep the last exchange of a main chat however long it is", () => {
    const messages = talk(4, 40_000);
    expect(threadFold(messages, MAIN_CHAT)!.older).toHaveLength(2);
    expect(threadFold(messages.slice(0, 2), MAIN_CHAT)).toBeNull();
  });

  it("fold the oldest messages of a main chat and carry the notes so far forward", () => {
    const longer = [...talk(40, 1_200), { role: "user" as const, content: "latest", createdAt: 999, runId: "last" }];
    const fold = threadFold(longer, MAIN_CHAT)!;
    expect(fold.through).toBe(fold.older.at(-1)!.createdAt);
    const transcript = threadFoldTranscript("## Done so far\nA deck on cells (id d1).", fold.older);
    expect(transcript.startsWith("NOTES SO FAR:\n## Done so far")).toBe(true);
    expect(transcript).toMatch(/USER: turn 0/);
    expect(transcript).not.toMatch(/latest/);
  });
});

describe("system prompt", () => {
  it("carries the skill index and environment, with an advisory 2,200-word budget", () => {
    const words = SPECTRA_SYSTEM_PROMPT.split(/\s+/).length;
    if (words > 2200) console.warn(`System prompt is ${words} words; aim for about 2,200 when clarity allows.`);
    const prompt = buildSystemPrompt({
      now: Date.UTC(2026, 9, 3, 10),
      timeZone: "Europe/Madrid",
      user: { name: "Ana", role: "student", subjects: ["Biology HL"] },
      page: "Editing document \"Cells\"",
      open: [{ id: "wx1", type: "document", title: "Cells" }],
      selection: { text: "mitochondria", in: { id: "wx1", type: "document", title: "Cells" } },
      references: [{ id: "th1", type: "thread", title: "Exam plan" }],
      bridge: "online (Ana's laptop)",
      permissions: "Changes that cannot be undone and settings changes ask the user first.",
    });
    expect(prompt).toMatch(/- presentation: Slide decks/);
    expect(prompt).toMatch(/Saturday, 3 October 2026/);
    expect(prompt).not.toMatch(/propose_operation|submit_plan/);
  });

  it("names what is open and pointed at with ids, types and titles only", () => {
    const block = environmentBlock({
      now: Date.UTC(2026, 9, 3, 10),
      timeZone: "Europe/Madrid",
      page: "Editing document \"Cells\"",
      open: [
        { id: "wx1", type: "document", title: "Cells" },
        { id: "wx2", type: "presentation", title: "Mitosis" },
      ],
      selection: { text: "the inner membrane", in: { id: "wx1", type: "document", title: "Cells" } },
      references: [{ id: "th1", type: "thread", title: "Exam plan" }],
      bridge: "online (Ana's laptop)",
      permissions: "Ask first.",
    });
    expect(block).toContain('Open: document "Cells" (id wx1); presentation "Mitosis" (id wx2)');
    expect(block).toContain('Selection in document "Cells" (id wx1): "the inner membrane"');
    expect(block).toContain('Referenced with @: thread "Exam plan" (id th1)');
    expect(block).toContain("Bridge: online (Ana's laptop)");
    expect(block).not.toMatch(/Outline|Focused/);
  });

  it("tells the model to search and read instead of expecting content", () => {
    expect(SPECTRA_SYSTEM_PROMPT).toMatch(/never its content/);
    expect(SPECTRA_SYSTEM_PROMPT).toMatch(/Otherwise search: it covers every space and class/);
    expect(SPECTRA_SYSTEM_PROMPT).not.toMatch(/focused artifact with its outline/);
  });
});

describe("runHarness", () => {
  function model(turns: ModelTurn[]): ModelCaller {
    let index = 0;
    return async ({ onText }) => {
      const turn = turns[Math.min(index++, turns.length - 1)]!;
      if (turn.text) onText(turn.text);
      return turn;
    };
  }

  it("streams, records the artifact, checkpoints per tool and survives bookkeeping failures", async () => {
    const backend = new MemoryBackend();
    const events: HarnessEvent[] = [];
    const checkpoints: RunCheckpoint["status"][] = [];
    let failNext = true;
    const result = await runHarness({
      runId: "r1",
      backend,
      signal: new AbortController().signal,
      prompt: "Make notes on mitosis",
      environment: { now: 0 },
      permissions: DEFAULT_PERMISSION_PREFS,
      titleWriter: null,
      compactor: null,
      callModel: model([
        {
          text: "",
          toolCalls: [{ id: "t1", name: "create_artifact", arguments: JSON.stringify({ type: "document", title: "Mitosis", content: { markdown: "# Mitosis\n\nCells divide in four phases." } }) }],
        },
        { text: "Made your notes on mitosis.", toolCalls: [] },
      ]),
      sink: {
        emit: (event) => events.push(event),
        checkpoint: async ({ status }) => {
          checkpoints.push(status);
          if (failNext) {
            failNext = false;
            throw new Error("Convex is down");
          }
        },
      },
    });
    expect(result.status).toBe("completed");
    expect(result.state.text).toBe("Made your notes on mitosis.");
    expect(events.map((event) => event.type)).toEqual(["answering", "visual_draft", "step_start", "step_end", "artifact", "text"]);
    // What it writes is shown as it is written, all of it by the time it is saved.
    expect(events[1]).toMatchObject({ kind: "work", workType: "document", title: "Mitosis", whole: true });
    expect(events[4]).toMatchObject({ type: "artifact", artifact: { title: "Mitosis", action: "created" } });
    expect(checkpoints.at(-1)).toBe("completed");
    expect([...backend.artifacts.values()]).toHaveLength(1);
  });

  it("carries a course guide it read into the thread's next message instead of reading it again", async () => {
    const backend = new MemoryBackend();
    const read = { id: "s1", name: "read_syllabus", arguments: JSON.stringify({ subject: "Physics HL" }) };
    const base = {
      backend, environment: { now: 0 }, permissions: DEFAULT_PERMISSION_PREFS, titleWriter: null, compactor: null,
      sink: { emit: () => {}, checkpoint: async () => {} },
    };
    const first = await runHarness({
      ...base, runId: "r1", signal: new AbortController().signal, prompt: "Plan my Physics revision",
      callModel: model([{ text: "", toolCalls: [read] }, { text: "Here is your plan.", toolCalls: [] }]),
    });
    expect(first.carriedReads).toEqual([{ name: "read_syllabus", arguments: read.arguments }]);

    const seen: HarnessMessage[][] = [];
    const second = await runHarness({
      ...base, runId: "r2", signal: new AbortController().signal, prompt: "Now make flashcards for it",
      history: [{ role: "user", content: "Plan my Physics revision" }, { role: "assistant", content: "Here is your plan." }],
      carriedReads: first.carriedReads,
      callModel: async ({ messages, onText }) => {
        seen.push(messages);
        if (seen.length === 1) return { text: "", toolCalls: [{ ...read, id: "s2" }] };
        onText("Flashcards made.");
        return { text: "Flashcards made.", toolCalls: [] };
      },
    });
    expect(second.status).toBe("completed");
    const opening = seen[0]!.filter((message) => message.role !== "system");
    // The guide sits after the first message, where the next run will have it too.
    expect(opening[2]).toMatchObject({ role: "tool", tool_call_id: "carried-0" });
    expect(opening.at(-1)).toMatchObject({ role: "user" });
    expect(seen[1]!.at(-1)).toEqual({ role: "tool", tool_call_id: "s2", content: ALREADY_READ_RESULT });
    expect(second.carriedReads).toEqual(first.carriedReads);
  });

  it("starts with the guide a thread was given, and keeps it, but doesn't carry one a run loaded itself", async () => {
    const backend = new MemoryBackend();
    const given = { name: "load_skill", arguments: JSON.stringify({ name: "first-tidy" }) };
    const seen: HarnessMessage[][] = [];
    const run = (carriedReads: (typeof given)[], turns: Parameters<typeof model>[0]) => {
      const answer = model(turns);
      return runHarness({
        backend, environment: { now: 0 }, permissions: DEFAULT_PERMISSION_PREFS, titleWriter: null, compactor: null, sink: { emit: () => {}, checkpoint: async () => {} },
        runId: "r1", signal: new AbortController().signal, prompt: "Get that ready", history: [{ role: "assistant", content: "What are you in the middle of?" }], carriedReads,
        callModel: (turn) => (seen.push([...turn.messages]), answer(turn)),
      });
    };
    const first = await run([given], [{ text: "Ready.", toolCalls: [] }]);
    expect(seen[0]!.find((message) => message.role === "tool")).toMatchObject({ content: expect.stringContaining("# Putting everything in order") });
    expect(first.carriedReads).toEqual([given]);
    const loaded = await run([], [{ text: "", toolCalls: [{ id: "s1", ...given }] }, { text: "Ready.", toolCalls: [] }]);
    expect(loaded.carriedReads).toEqual([]);
  });

  it("starts a follow-up with the artifact as it stands now, and says so in a line when it is read once more", async () => {
    const backend = new MemoryBackend();
    const markdown = (word: string) => ({ markdown: `# Waves\n\n${`${word} travel through water and carry energy from one place to another. `.repeat(20)}` });
    const { id } = await backend.createArtifact({ type: "document", title: "Waves", content: authorNew("document", markdown("Waves"), { timeZone: "UTC" }).content as Record<string, unknown>, summary: "", toolCallId: "t0" });
    const base = { backend, environment: { now: 0 }, permissions: DEFAULT_PERMISSION_PREFS, titleWriter: null, compactor: null, sink: { emit: () => undefined, checkpoint: async () => undefined } };
    const read = { id: "a1", name: "read_artifact", arguments: JSON.stringify({ id }) };
    const first = await runHarness({
      ...base, runId: "r1", signal: new AbortController().signal, prompt: "Is my waves page any good?",
      callModel: model([{ text: "", toolCalls: [read] }, { text: "It is.", toolCalls: [] }]),
    });
    expect(first.carriedReads).toEqual([{ name: "read_artifact", arguments: read.arguments }]);

    // They changed it themselves in between.
    await backend.updateArtifact({ id, type: "document", content: authorNew("document", markdown("Ripples"), { timeZone: "UTC" }).content as Record<string, unknown>, summary: "", toolCallId: "t1" } as never);
    const seen: HarnessMessage[][] = [];
    await runHarness({
      ...base, runId: "r2", signal: new AbortController().signal, prompt: "And the first line?",
      history: [{ role: "user", content: "Is my waves page any good?" }, { role: "assistant", content: "It is." }],
      carriedReads: first.carriedReads,
      callModel: async ({ messages, onText }) => {
        seen.push(messages);
        if (seen.length === 1) return { text: "", toolCalls: [{ ...read, id: "a2" }] };
        onText("Ripples.");
        return { text: "Ripples.", toolCalls: [] };
      },
    });
    const carried = seen[0]!.find((message) => message.role === "tool");
    expect(String(carried?.content)).toContain("Ripples travel");
    expect(seen[1]!.at(-1)).toEqual({ role: "tool", tool_call_id: "a2", content: UNCHANGED_RESULT });
  });

  it("never shows loading a skill as a step", async () => {
    const events: HarnessEvent[] = [];
    const result = await runHarness({
      runId: "r-skill",
      backend: new MemoryBackend(),
      signal: new AbortController().signal,
      prompt: "Make a deck on cells",
      environment: { now: 0 },
      permissions: DEFAULT_PERMISSION_PREFS,
      titleWriter: null,
      compactor: null,
      callModel: model([
        { text: "", toolCalls: [{ id: "s1", name: "load_skill", arguments: JSON.stringify({ name: "presentation" }) }] },
        { text: "Here is the plan.", toolCalls: [] },
      ]),
      sink: { emit: (event) => events.push(event), checkpoint: async () => undefined },
    });
    expect(result.status).toBe("completed");
    expect(events.map((event) => event.type)).toEqual(["answering", "text"]);
    expect(JSON.stringify(events)).not.toMatch(/Getting ready|skill/i);
  });

  it("names the thread of a run that asks a question in its first turn", async () => {
    const events: HarnessEvent[] = [];
    const runtime = { provider: "codex", model: "gpt-6-luna", accountId: "selected-owner" };
    const titleWriter = vi.fn(async () => ({ title: "Biology unit plan" }));
    const result = await runHarness({
      runId: "r-ask",
      backend: new MemoryBackend(),
      signal: new AbortController().signal,
      prompt: "Plan my biology unit",
      environment: { now: 0 },
      permissions: DEFAULT_PERMISSION_PREFS,
      wantTitle: true,
      titleWriter,
      runtime,
      compactor: null,
      callModel: model([
        { text: "", toolCalls: [{ id: "q1", name: "ask_user", arguments: JSON.stringify({ question: "Which unit?" }) }] },
      ]),
      sink: { emit: (event) => events.push(event), checkpoint: async () => undefined },
    });
    expect(result.status).toBe("paused");
    await result.titling;
    expect(titleWriter).toHaveBeenCalledWith(expect.objectContaining({ runtime }), expect.any(AbortSignal));
    expect(events.filter((event) => event.type === "thread_title")).toEqual([{ type: "thread_title", title: "Biology unit plan" }]);
  });

  it("names a thread from the artifact in focus, apart from the other conversations", async () => {
    const titleWriter = vi.fn(async () => ({ title: "Physics progress summary" }));
    const result = await runHarness({
      runId: "r-focus",
      backend: new MemoryBackend(),
      signal: new AbortController().signal,
      prompt: "Summarise this document",
      environment: { now: 0, open: [{ id: "a1", type: "document", title: "Physics progress" }] },
      permissions: DEFAULT_PERMISSION_PREFS,
      wantTitle: true,
      titleWriter,
      otherThreadTitles: async () => ["Document summary request", "Summarize a document"],
      compactor: null,
      callModel: model([{ text: "Here it is.", toolCalls: [] }]),
      sink: { emit: () => undefined, checkpoint: async () => undefined },
    });
    await result.titling;
    expect(titleWriter).toHaveBeenCalledWith(
      expect.objectContaining({ focus: "Physics progress", others: ["Document summary request", "Summarize a document"] }),
      expect.any(AbortSignal),
    );
  });

  it("still names the thread when the other titles cannot be read", async () => {
    const titleWriter = vi.fn(async () => ({ title: "Cells" }));
    const result = await runHarness({
      runId: "r-noothers",
      backend: new MemoryBackend(),
      signal: new AbortController().signal,
      prompt: "Cells",
      environment: { now: 0 },
      permissions: DEFAULT_PERMISSION_PREFS,
      wantTitle: true,
      titleWriter,
      otherThreadTitles: async () => { throw new Error("offline"); },
      compactor: null,
      callModel: model([{ text: "Sure.", toolCalls: [] }]),
      sink: { emit: () => undefined, checkpoint: async () => undefined },
    });
    await result.titling;
    expect(titleWriter).toHaveBeenCalledWith(expect.not.objectContaining({ others: expect.anything() }), expect.any(AbortSignal));
  });

  it("binds history to this thread and puts the new message last", async () => {
    let seen: HarnessMessage[] = [];
    await runHarness({
      runId: "r2",
      backend: new MemoryBackend(),
      signal: new AbortController().signal,
      prompt: "And now?",
      history: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello" },
      ],
      environment: { now: 0 },
      permissions: DEFAULT_PERMISSION_PREFS,
      titleWriter: null,
      compactor: null,
      callModel: async ({ messages }) => {
        seen = messages;
        return { text: "ok", toolCalls: [] };
      },
      sink: { emit: () => undefined, checkpoint: async () => undefined },
    });
    expect(seen.map((message) => message.role)).toEqual(["system", "user", "assistant", "system", "user"]);
    expect(seen.at(-1)).toEqual({ role: "user", content: "And now?" });
  });
});
