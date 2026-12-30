import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSessionNews } from "../../../../../../shared/agent-session";
import { recordProviderUsage } from "../../run-usage";
import { answeringAi } from "../answering";
import { forgetBackend } from "../backends";
import { summaryWithFiles, notesMessage, attachedFileNote } from "../compaction";
import { MemoryBackend } from "../memory-backend";
import { forgetRefusedCacheMarks } from "../model";
import { DEFAULT_PERMISSION_PREFS } from "../permissions";
import { runHarness, type HarnessEvent, type HarnessRunInput, type RunCheckpoint } from "../run";
import { forgetOlderDesktops } from "../session-runtime";
import type { LoopState } from "../loop";
import { pretendComputer } from "./pretend-computer";

vi.mock("@/lib/connectors/gateway", () => ({ connectorGateway: async () => ({ open: true }) }));
vi.mock("../../run-usage", async (original) => ({ ...(await original<typeof import("../../run-usage")>()), recordProviderUsage: vi.fn() }));

/*
 * One protocol above every AI (docs/ai/HARNESS.md). The same run, answered by
 * each of them: what a person sees, what is kept and what Spectra's tools do
 * has to be the same, whoever writes the words.
 */

type Turn = { text?: string; calls?: Array<{ name: string; args: Record<string, unknown> }>; /** Words that come and then nothing: the run is stopped or spoken to. */ hangs?: true };

type Pretend = {
  input: Partial<HarnessRunInput>;
  /** Everything it was told so far, in order. */
  told: () => string;
};

/** Spectra AI's first model, as its maker answers. */
function spectraFirst(turns: Turn[]): Pretend {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  const told: string[] = [];
  let at = 0;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    told.push(String(init.body));
    const turn = turns[at++] ?? { text: "" };
    const lines: Array<{ type: string } & Record<string, unknown>> = [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", content: [], model: "m", stop_reason: null, usage: { input_tokens: 20, cache_read_input_tokens: 80, output_tokens: 1 } } },
    ];
    if (turn.text) lines.push({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: turn.text } }, { type: "content_block_stop", index: 0 });
    for (const [index, call] of (turn.calls ?? []).entries())
      lines.push(
        { type: "content_block_start", index: index + 1, content_block: { type: "tool_use", id: `toolu_${at}_${index}`, name: call.name, input: {} } },
        { type: "content_block_delta", index: index + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.args) } },
        { type: "content_block_stop", index: index + 1 },
      );
    const shown = turn.hangs ? lines.slice(0, 3) : [...lines, { type: "message_delta", delta: { stop_reason: turn.calls ? "tool_use" : "end_turn" }, usage: { output_tokens: 10 } }, { type: "message_stop" }];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(shown.map((line) => `event: ${line.type}\ndata: ${JSON.stringify(line)}\n\n`).join("")));
        if (!turn.hangs) return controller.close();
        init.signal?.addEventListener("abort", () => controller.error(init.signal!.reason), { once: true });
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  return { input: { runtime: { provider: "spectra" } }, told: () => told.join("\n") };
}

/** Spectra AI's other model, as its provider answers. */
function spectra(turns: Turn[]): Pretend {
  const told: string[] = [];
  let at = 0;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    told.push(String(init.body));
    const turn = turns[at++] ?? { text: "" };
    const lines: unknown[] = [];
    if (turn.text) lines.push({ choices: [{ delta: { content: turn.text } }] });
    if (turn.calls) lines.push({ choices: [{ delta: { tool_calls: turn.calls.map((call, index) => ({ index, id: `c${at}-${index}`, function: { name: call.name, arguments: JSON.stringify(call.args) } })) } }] });
    lines.push({ choices: [{ delta: {}, finish_reason: turn.calls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 80 } } });
    const bytes = new TextEncoder().encode(lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).slice(0, turn.hangs ? 1 : undefined).join("") + (turn.hangs ? "" : "data: [DONE]\n\n"));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        if (!turn.hangs) return controller.close();
        init.signal?.addEventListener("abort", () => controller.error(init.signal!.reason), { once: true });
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  return { input: { runtime: { provider: "spectra" } }, told: () => told.join("\n") };
}

/** Codex or Claude, kept open on the person's computer. */
const onComputer = (provider: "codex" | "claude") => (turns: Turn[]): Pretend => {
  const computer = pretendComputer();
  let at = 0;
  let calls = 0;
  let left = 0;
  let message = "";
  const go = () => {
    const turn = turns[at++] ?? { text: "" };
    const news: AgentSessionNews[] = [];
    if (turn.text) news.push({ is: "words", partId: `p${at}`, text: turn.text });
    left = turn.calls?.length ?? 0;
    for (const call of turn.calls ?? []) news.push({ is: "tool-call", callId: `t${++calls}`, name: call.name, input: call.args });
    if (!turn.calls && !turn.hangs)
      news.push(
        { is: "usage", usage: { model: "m", input: 100, cached: 80, cacheWritten: 0, output: 10, thinking: 0 } },
        { is: "turn-done", messageId: message, end: "finished" },
      );
    computer.tell(...news);
  };
  computer.onSay((command) => {
    message = command.messageId;
    // Joined a turn that goes on: it is read there, and the next words are to it.
    go();
  });
  computer.onResult(() => {
    left -= 1;
    if (left === 0) go();
  });
  return {
    input: { runtime: { provider, accountId: "a", order: [{ maker: provider, model: "m", name: "M" }] }, computer: { threadId: "t", kept: [], open: computer.open } },
    told: () => JSON.stringify(computer.commands),
  };
};

const AIS = [["Spectra AI", spectraFirst], ["Spectra AI's other model", spectra], ["Codex", onComputer("codex")], ["Claude", onComputer("claude")]] as const;

async function run(ai: Pretend, input: Partial<HarnessRunInput> & { prompt: string }, sink: Partial<HarnessRunInput["sink"]> = {}) {
  const events: HarnessEvent[] = [];
  const checkpoints: RunCheckpoint[] = [];
  const backend = (input.backend as MemoryBackend | undefined) ?? new MemoryBackend();
  const result = await runHarness({
    runId: "r1",
    signal: new AbortController().signal,
    environment: { now: Date.UTC(2026, 11, 1, 9) },
    permissions: DEFAULT_PERMISSION_PREFS,
    titleWriter: null,
    compactor: null,
    ...ai.input,
    ...input,
    backend,
    sink: {
      emit: (event) => events.push(event),
      checkpoint: async (checkpoint) => void checkpoints.push(structuredClone(checkpoint)),
      ...sink,
    },
  });
  return { result, events, checkpoints, backend };
}

/** What a person sees of it: each step once, however early a program tells of it. */
const seen = (events: HarnessEvent[]) => [...new Set(events.flatMap((event) => {
    if (event.type === "text" || event.type === "visual_draft") return [];
    if (event.type === "step_start") return [`${event.type} ${event.label} ${event.effect}`];
    if (event.type === "step_end") return [`${event.type} ${event.label} ${event.ok}`];
    if (event.type === "artifact") return [`artifact ${event.artifact.type} ${event.artifact.title} ${event.artifact.action}`];
    return [event.type];
  }))];

const makeNotes = { name: "create_artifact", args: { type: "document", title: "Mitosis", content: { markdown: "# Mitosis\n\nCells divide in four phases." } } };

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "test");
  vi.stubEnv("SPECTRA_MODEL_ID", "openai/gpt-6-luna");
  vi.stubEnv("SPECTRA_FALLBACK_MODEL_ID", "");
  vi.stubEnv("SPECTRA_AI_RUNTIME", undefined);
  forgetRefusedCacheMarks();
  forgetBackend();
  forgetOlderDesktops();
  vi.mocked(recordProviderUsage).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(AIS)("answered by %s", (_name, answered) => {
  it("answers, and says who did and what it used", async () => {
    const ai = answered([{ text: "Osmosis is water moving." }]);
    const { result, events } = await run(ai, { prompt: "What is osmosis?" });
    const maker = ai.input.runtime!.provider;
    expect(result).toMatchObject({ status: "completed", answered: { by: { maker }, moves: [] } });
    // Said once, as it begins. What answers as Spectra AI is told to nobody.
    expect(events.filter((event) => event.type === "answering")).toEqual([{ type: "answering", by: maker === "spectra" ? { maker, name: "Spectra AI" } : { maker, model: "m", name: "M" } }]);
    expect(result.state.text).toBe("Osmosis is water moving.");
    expect(events.flatMap((event) => (event.type === "text" ? [event.delta] : [])).join("")).toBe("Osmosis is water moving.");
    // Each in its own provider's words; counted alike (run-usage.ts).
    const used = JSON.stringify(vi.mocked(recordProviderUsage).mock.calls);
    for (const count of [100, 80, 10]) expect(used).toContain(`:${count}`);
  });

  it("is told the instructions, the notes, what was said and where the person is", async () => {
    const ai = answered([{ text: "Yes." }]);
    await run(ai, {
      prompt: "Go on with it",
      history: [notesMessage("## Settled, and why\nThe essay is about Versailles."), { role: "user", content: "Make it shorter" }, { role: "assistant", content: "It is 800 words now." }],
      environment: { now: Date.UTC(2026, 11, 1, 9), workChat: { role: "main", work: { workId: "w1", title: "History IA", record: { goal: "a 7", next: "the conclusion" } }, helpers: [], earlier: [] } },
    });
    for (const words of ["You are Spectra", "The essay is about Versailles.", "It is 800 words now.", "the conclusion", "Go on with it"]) expect(ai.told()).toContain(words);
  });

  it("uses Spectra's tools, with the same steps, artifact and digest", async () => {
    const ai = answered([{ calls: [makeNotes] }, { text: "Made your notes." }]);
    const { result, events, backend } = await run(ai, { prompt: "Make notes on mitosis" });
    expect(result.status).toBe("completed");
    expect(result.state.text.trim()).toBe("Made your notes.");
    expect([...backend.artifacts.values()].map((artifact) => artifact.title)).toContain("Mitosis");
    expect(seen(events)).toEqual(["answering", "step_start Creating *Mitosis* write", "step_end Created *Mitosis* true", "artifact document Mitosis created"]);
    expect(result.carriedReads).toEqual([expect.objectContaining({ name: "read_artifact" })]);
  });

  it("stops at a question, keeps its place, and goes on with the answer", async () => {
    const turns: Turn[] = [{ calls: [{ name: "ask_user", args: { question: "Which topic?", options: ["Cells", "Genes"] } }] }, { text: "Cells it is." }];
    const ai = answered(turns);
    const first = await run(ai, { prompt: "Quiz me" });
    expect(first.result).toMatchObject({ status: "paused", pending: { kind: "question", question: "Which topic?" } });
    expect(seen(first.events)).toContain("input_required");
    const state = JSON.parse(JSON.stringify(first.checkpoints.at(-1)!.state)) as LoopState;
    const second = await run(ai, { prompt: "Quiz me", resume: { state, answer: { kind: "question", text: "Cells" } } });
    expect(second.result.status).toBe("completed");
    expect(second.result.state.text).toContain("Cells it is.");
    expect(ai.told()).toContain("Cells");
  });

  it("waits for a yes where the person asked for one, and does it only then", async () => {
    const asks = { ...DEFAULT_PERMISSION_PREFS, rows: { ...DEFAULT_PERMISSION_PREFS.rows, library: "ask" as const } };
    const ai = answered([{ calls: [makeNotes] }, { text: "Left as it was." }]);
    const backend = new MemoryBackend();
    const first = await run(ai, { prompt: "Make notes", permissions: asks, backend });
    expect(first.result).toMatchObject({ status: "paused", pending: { kind: "approval" } });
    expect(backend.artifacts.size).toBe(0);
    const state = JSON.parse(JSON.stringify(first.checkpoints.at(-1)!.state)) as LoopState;
    const second = await run(ai, { prompt: "Make notes", permissions: asks, backend, resume: { state, answer: { kind: "approval", allowed: false } } });
    expect(second.result.status).toBe("completed");
    expect(backend.artifacts.size).toBe(0);
    expect(second.result.state.text).toContain("Left as it was.");
  });

  it("takes in what the person says while it works", async () => {
    const ai = answered([{ calls: [makeNotes] }, { text: "Shorter, then." }]);
    let sent = false;
    const { result } = await run(ai, { prompt: "Make notes on mitosis" }, {
      checkpoint: async () => {
        if (sent) return;
        sent = true;
        return { steers: [{ id: "s1", text: "Keep it to one page please" }] };
      },
    });
    expect(result.status).toBe("completed");
    expect(ai.told()).toContain("Keep it to one page please");
  });

  it("keeps what it wrote when the person stops it", async () => {
    const stop = new AbortController();
    const ai = answered([{ text: "Osmosis is", hangs: true }]);
    const { result } = await run(ai, { prompt: "What is osmosis?", signal: stop.signal }, { emit: (event) => void (event.type === "text" && setTimeout(() => stop.abort(new Error("stopped")), 5)) });
    expect(result.status).toBe("stopped");
    expect(result.state.text).toContain("Osmosis is");
  });

  it("reads what came with a message, and knows after a fold what was sent before", async () => {
    const ai = answered([{ text: "Read." }]);
    const old = [{ role: "user" as const, content: `Here is my draft\n${attachedFileNote({ name: "Draft.pdf", id: "f1" })}` }];
    await run(ai, {
      prompt: "Compare them",
      attachments: [{ type: "text", text: 'Attached file "New.txt":\nThe new words' }],
      history: [notesMessage(summaryWithFiles("## Still open\nThe title", old))],
    });
    for (const words of ["The new words", "Draft.pdf", "file id f1", "The title"]) expect(ai.told()).toContain(words);
  });

  it("asks the chat it helps when it lacks something, and stops there", async () => {
    const ai = answered([{ calls: [{ name: "ask_chat", args: { question: "Which edition of the book?" } }] }, { text: "Second edition." }]);
    const { result } = await run(ai, {
      prompt: "Find the page",
      environment: { now: Date.UTC(2026, 11, 1, 9), workChat: { role: "helper", work: { workId: "w1", title: "History IA", record: { goal: "a 7" } }, name: "Mia", edits: [] } },
    });
    expect(result).toMatchObject({ status: "paused", pending: { question: "Which edition of the book?" } });
  });
});

describe("who answers", () => {
  const base = { runId: "r", environment: {} };
  it("has one shape, and only what an AI brings of itself differs", () => {
    const own = answeringAi({ ...base, runtime: { provider: "spectra" } }, () => {});
    expect(own.remembers).toBe(false);
    expect([own.keeps(), own.who().maker, own.computer]).toEqual([false, "spectra", undefined]);
    const kept = [{ record: { provider: "claude" as const, sessionId: "s", computerId: "pc", throughMessageId: "r0" }, since: [] }];
    const theirs = answeringAi({ ...base, runtime: { provider: "claude", accountId: "a" }, computer: { threadId: "t", kept } }, () => {});
    expect(theirs.remembers).toBe(true);
    expect([theirs.who().maker, Boolean(theirs.computer)]).toEqual(["claude", true]);
    // The conversation it kept is another AI's.
    expect(answeringAi({ ...base, runtime: { provider: "codex", accountId: "a" }, computer: { threadId: "t", kept } }, () => {}).remembers).toBe(false);
  });
});
