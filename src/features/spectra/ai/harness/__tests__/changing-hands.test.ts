import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentSessionError } from "../../../../../../shared/agent-session";
import { forgetBackend } from "../backends";
import type { LoopState } from "../loop";
import { MemoryBackend } from "../memory-backend";
import { DEFAULT_PERMISSION_PREFS } from "../permissions";
import { runHarness, type HarnessEvent, type HarnessRunInput, type RunCheckpoint } from "../run";
import { forgetOlderDesktops } from "../session-runtime";
import { SPECTRA, type Answerable } from "../who-answers";
import { pretendComputer } from "./pretend-computer";

vi.mock("@/lib/connectors/gateway", () => ({ connectorGateway: async () => ({ open: true }) }));

/*
 * A whole run that changes hands on the way: at a limit, by the person, and
 * back. One conversation per maker, nothing written twice, and what the page
 * needs to draw the line where it changed.
 */

const opus: Answerable = { maker: "claude", model: "opus", family: "opus", name: "Opus 5.6", level: "medium" };
const sonnet: Answerable = { maker: "claude", model: "sonnet", family: "sonnet", name: "Sonnet 5.6", level: "medium" };

const told: string[] = [];
/** Spectra AI, answering these in turn. */
function spectraSays(...answers: string[]) {
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    told.push(String(init.body));
    const lines = [{ choices: [{ delta: { content: answers.shift() ?? "" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }];
    return new Response(`${lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join("")}data: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
}

async function run(input: Partial<HarnessRunInput>) {
  const events: HarnessEvent[] = [];
  const checkpoints: RunCheckpoint[] = [];
  const result = await runHarness({
    runId: "r2",
    backend: new MemoryBackend(),
    signal: new AbortController().signal,
    prompt: "Explain osmosis",
    environment: {} as HarnessRunInput["environment"],
    permissions: DEFAULT_PERMISSION_PREFS,
    titleWriter: null,
    compactor: null,
    sink: { emit: (event) => void events.push(event), checkpoint: async (checkpoint) => void checkpoints.push(JSON.parse(JSON.stringify(checkpoint)) as RunCheckpoint) },
    ...input,
  });
  return { result, events, checkpoints, answering: events.flatMap((event) => (event.type === "answering" ? [event] : [])) };
}
const refuses = (message: string, until?: number) => ({ is: "turn-done", messageId: message, end: "failed", error: { kind: "limit", message: "limit", ...(until ? { until } : {}) } satisfies AgentSessionError }) as const;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  vi.stubEnv("OPENROUTER_API_KEY", "test");
  vi.stubEnv("SPECTRA_MODEL_ID", "openai/gpt-6-luna");
  vi.stubEnv("SPECTRA_FALLBACK_MODEL_ID", "");
  vi.stubEnv("SPECTRA_AI_RUNTIME", undefined);
  forgetBackend();
  forgetOlderDesktops();
  told.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("a limit in the middle of a sentence goes on with the next model in the same conversation", async () => {
  const computer = pretendComputer();
  const standing = vi.fn();
  computer.onSay((command, turn) => (turn === 1 ? computer.tell({ is: "words", partId: "a", text: "Osmosis is water" }, refuses(command.messageId, 9_000)) : computer.tell({ is: "words", partId: "b", text: "moving through a membrane." }, { is: "turn-done", messageId: command.messageId, end: "finished" })));
  const { result, answering } = await run({ runtime: { provider: "claude", order: [opus, sonnet, SPECTRA] }, computer: { threadId: "t", kept: [], open: computer.open }, onStanding: standing });
  expect(result.status).toBe("completed");
  expect(result.state.text).toBe("Osmosis is moving through a membrane.");
  expect(computer.done()).toEqual(["start", "say", "set", "say"]);
  expect(computer.commands[2]).toMatchObject({ settings: { model: "sonnet" } });
  // The last word may have been half there: it goes, and whoever goes on writes it again.
  expect(computer.said()[1]).toContain("ends with ⟦Osmosis is ⟧");
  // It has its own words already: only told to go on.
  expect(computer.said()[1]).toContain("broke off here");
  expect(computer.said()[1]).not.toContain("Explain osmosis");
  expect(answering).toEqual([
    { type: "answering", by: { maker: "claude", model: "opus", name: "Opus 5.6", level: "medium" } },
    { type: "answering", by: expect.objectContaining({ name: "Sonnet 5.6" }), move: expect.objectContaining({ why: "limit", until: 9_000, at: "Osmosis is water".length }) },
  ]);
  expect(result.answered).toMatchObject({ by: { name: "Sonnet 5.6" }, instead: { who: { name: "Opus 5.6" }, why: "limit" }, moves: [{ why: "limit" }] });
  expect(standing).toHaveBeenCalledWith({ who: opus, spent: { until: 9_000, whole: false } });
});

it("Spectra AI takes over with what was said and done, and its model is named to nobody", async () => {
  const computer = pretendComputer();
  spectraSays("moves, so your cells keep their shape.");
  computer.onSay((command) => computer.tell({ is: "words", partId: "a", text: "Water moves," }, { is: "step", stepId: "s", kind: "command", title: "npm test" }, { is: "step-done", stepId: "s", state: "done" }, refuses(command.messageId)));
  const { result, answering } = await run({ runtime: { provider: "claude", order: [opus, SPECTRA] }, computer: { threadId: "t", kept: [], open: computer.open } });
  expect(result.status).toBe("completed");
  expect(result.state.text).toBe("Water moves, so your cells keep their shape.");
  for (const words of ["Explain osmosis", "ends with ⟦Water ⟧", "broke off here", "Ran npm test: worked"]) expect(told[0]).toContain(words);
  expect(answering.at(-1)!.by).toEqual({ maker: "spectra", name: "Spectra AI" });
});

it("a drawing that was cut in the middle is taken out, and written again whole", async () => {
  const computer = pretendComputer();
  const drawing = "```svg\n<rect y=\"106\"/>\n```";
  computer.onSay((command, turn) => (turn === 1 ? computer.tell({ is: "words", partId: "a", text: `Here:\n\n${drawing.slice(0, 18)}` }, refuses(command.messageId, 9_000)) : computer.tell({ is: "words", partId: "b", text: `${drawing}\n\nDone.` }, { is: "turn-done", messageId: command.messageId, end: "finished" })));
  const { result, events } = await run({ runtime: { provider: "claude", order: [opus, sonnet, SPECTRA] }, computer: { threadId: "t", kept: [], open: computer.open } });
  expect(result.state.text).toBe(`Here:\n\n${drawing}\n\nDone.`);
  expect(events).toContainEqual({ type: "text_reset", text: "Here:\n\n" });
  expect(computer.said()[1]).toContain("write the whole block again");
});

it("a block the person stopped is closed before anything else is written", async () => {
  const stop = new AbortController();
  const computer = pretendComputer();
  computer.onSay(() => computer.tell({ is: "words", partId: "a", text: "```js\nlet a" }));
  const first = await run({ runtime: { order: [opus] }, computer: { threadId: "t", kept: [], open: computer.open }, signal: stop.signal, sink: { emit: (event) => void (event.type === "text" && setTimeout(() => stop.abort(new Error("stopped")), 5)), checkpoint: async () => undefined } });
  expect(first.result.state.text).toBe("```js\nlet a");
  computer.onSay((command) => computer.tell({ is: "words", partId: "b", text: "Shorter:" }, { is: "turn-done", messageId: command.messageId, end: "finished" }));
  const next = await run({ runtime: { order: [opus] }, computer: { threadId: "t", kept: [], open: computer.open }, restore: JSON.parse(JSON.stringify(first.result.state)) as LoopState });
  expect(next.result.state.text).toBe("```js\nlet a\n```\n\nShorter:");
});

it("begins with who is left, says so once, and comes back after the reset", async () => {
  spectraSays("Hello.", "Still me.");
  const spent = { chosen: opus, skipped: [{ who: opus, until: 9_000 }], order: [SPECTRA] };
  const first = await run({ runtime: { ...spent, before: { who: opus } } });
  expect(first.result.answered.moves).toEqual([{ from: expect.objectContaining({ name: "Opus 5.6" }), to: { maker: "spectra", name: "Spectra AI" }, why: "limit", until: 9_000, at: 0 }]);
  const { by, instead } = first.result.answered;
  const second = await run({ runtime: { ...spent, before: { who: by, instead } } });
  expect(second.result.answered.moves).toEqual([]);
  const computer = pretendComputer();
  const third = await run({ runtime: { chosen: opus, order: [opus, SPECTRA], before: { who: by, instead } }, computer: { threadId: "t", kept: [], open: computer.open } });
  expect(third.result.answered).toMatchObject({ by: { name: "Opus 5.6" }, moves: [{ from: { name: "Spectra AI" }, why: "back" }] });
  expect(third.result.answered.instead).toBeUndefined();
});

it("with nobody left keeps what was written and says who answers again first", async () => {
  const computer = pretendComputer();
  computer.onSay((command) => computer.tell({ is: "words", partId: "a", text: "So far." }, refuses(command.messageId, 9_000)));
  const { result } = await run({ runtime: { order: [opus] }, computer: { threadId: "t", kept: [], open: computer.open } });
  expect(result).toMatchObject({ status: "failed", state: { text: "So far." }, error: { waits: { who: { name: "Opus 5.6" }, until: 9_000 } } });
});

it("goes on in the middle of the sentence after a limit nobody could take over from", async () => {
  const computer = pretendComputer();
  computer.onSay((command, turn) => (turn === 1 ? computer.tell({ is: "words", partId: "a", text: "Magma rises. When it" }, refuses(command.messageId, 9_000)) : computer.tell({ is: "words", partId: "b", text: "it breaks through, it is lava." }, { is: "turn-done", messageId: command.messageId, end: "finished" })));
  const first = await run({ runtime: { order: [opus] }, computer: { threadId: "t", kept: [], open: computer.open } });
  expect(first.result).toMatchObject({ status: "failed", state: { text: "Magma rises. When " } });
  const next = await run({ runtime: { order: [opus] }, computer: { threadId: "t", kept: [], open: computer.open }, restore: JSON.parse(JSON.stringify(first.result.state)) as LoopState });
  expect(next.result.state.text).toBe("Magma rises. When it breaks through, it is lava.");
});

it("a stopped answer goes on with another model when the person asks for that now", async () => {
  const computer = pretendComputer();
  const stop = new AbortController();
  computer.onSay(() => computer.tell({ is: "words", partId: "a", text: "Osmosis is" }));
  const first = await run({ runtime: { order: [opus], choice: "claude:opus" }, computer: { threadId: "t", kept: [], open: computer.open }, signal: stop.signal, sink: { emit: (event) => void (event.type === "text" && setTimeout(() => stop.abort(new Error("stopped")), 5)), checkpoint: async () => undefined } });
  expect(first.result.status).toBe("stopped");
  computer.onSay((command) => computer.tell({ is: "words", partId: "b", text: "water moving." }, { is: "turn-done", messageId: command.messageId, end: "finished" }));
  const state = JSON.parse(JSON.stringify(first.result.state)) as LoopState;
  const next = await run({ runtime: { order: [sonnet], choice: "claude:sonnet" }, computer: { threadId: "t", kept: [], open: computer.open }, restore: state });
  expect(next.result.state.text).toBe("Osmosis is\n\nwater moving.");
  expect(next.result.answered.moves).toEqual([expect.objectContaining({ why: "chosen", from: expect.objectContaining({ name: "Opus 5.6" }), to: expect.objectContaining({ name: "Sonnet 5.6" }), at: "Osmosis is".length })]);
  expect(computer.done()).toContain("set");
});

it("chosen for the answer being written: it breaks off, the program is stopped, and the next worker goes on with that one", async () => {
  const computer = pretendComputer();
  const now = new AbortController();
  computer.onSay(() => computer.tell({ is: "step", stepId: "s", kind: "command", title: "npm test" }, { is: "step-done", stepId: "s", state: "done" }, { is: "words", partId: "a", text: "Osmosis is" }));
  const first = await run({ runtime: { order: [opus], choice: "claude:opus" }, computer: { threadId: "t", kept: [], open: computer.open }, changeNow: now.signal, sink: { emit: (event) => void (event.type === "text" && setTimeout(() => now.abort(), 5)), checkpoint: async () => undefined } });
  expect(first.result.status).toBe("yielded");
  expect(computer.done()).toEqual(["start", "say", "stop"]);
  spectraSays("is water moving.");
  const state = JSON.parse(JSON.stringify(first.result.state)) as LoopState;
  const next = await run({ runtime: { order: [SPECTRA], choice: "spectra" }, restore: state });
  expect(next.result.state.text).toBe("Osmosis is water moving.");
  expect(next.result.answered.moves).toEqual([expect.objectContaining({ why: "chosen", at: "Osmosis ".length })]);
  for (const words of ["Explain osmosis", "broke off here", "Ran npm test: worked"]) expect(told[0]).toContain(words);
});

it("what a program says of its plan is passed on, and a limit of the whole plan leaves its maker", async () => {
  const computer = pretendComputer();
  const onWindows = vi.fn();
  const standing = vi.fn();
  spectraSays("Hello.");
  computer.onSay((command) => computer.tell({ is: "windows", provider: "claude", limits: { rateLimitType: "five_hour", utilization: 1, resetsAt: 9 } }, { ...refuses(command.messageId, 9_000), error: { kind: "limit", message: "limit", until: 9_000, whole: true } }));
  const { result } = await run({ runtime: { order: [opus, sonnet, SPECTRA] }, computer: { threadId: "t", kept: [], open: computer.open, onWindows }, onStanding: standing });
  expect(result.answered.by.name).toBe("Spectra AI");
  expect(onWindows).toHaveBeenCalledWith("claude", [{ span: "session", usedPercent: 100, resetsAt: 9_000 }]);
  expect(standing).toHaveBeenCalledWith({ who: opus, spent: { until: 9_000, whole: true } });
});
