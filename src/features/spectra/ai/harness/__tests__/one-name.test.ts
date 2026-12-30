import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetBackend } from "../backends";
import { MemoryBackend } from "../memory-backend";
import { DEFAULT_PERMISSION_PREFS } from "../permissions";
import { runHarness, type HarnessEvent, type HarnessRunInput } from "../run";

/*
 * People and the AI itself know Spectra AI, and never which model or maker is
 * behind it (docs/ai/HARNESS.md, "Which model answers"). What the model is
 * sent and what a person gets is read here, also when both makers fail. The
 * queries a page reads are guarded in convex/spectra-talks.test.ts. A person's
 * own Codex, ChatGPT and Claude are other things, and keep their names.
 */

vi.mock("@/lib/connectors/gateway", () => ({ connectorGateway: async () => ({ open: true }) }));

const BEHIND = /haiku|\bluna\b|openrouter|bedrock|\bgpt|\bclaude-|anthropic(?!'s frontend-design)/i;

beforeEach(() => {
  forgetBackend();
  vi.stubEnv("OPENROUTER_API_KEY", "test");
  vi.stubEnv("SPECTRA_MODEL_ID", "openai/gpt-6-luna");
  vi.stubEnv("SPECTRA_FALLBACK_MODEL_ID", "");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function run(answer: (url: string) => Response) {
  const asked: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)));
    return answer(String(url));
  });
  const events: HarnessEvent[] = [];
  const kept: unknown[] = [];
  const input: HarnessRunInput = {
    runId: "r1",
    prompt: "Which model are you?",
    backend: new MemoryBackend(),
    signal: new AbortController().signal,
    environment: { now: Date.UTC(2026, 11, 1, 9) },
    permissions: DEFAULT_PERMISSION_PREFS,
    titleWriter: null,
    compactor: null,
    sink: { emit: (event) => void events.push(event), checkpoint: async (checkpoint) => void kept.push(structuredClone(checkpoint)) },
  };
  const result = await runHarness(input).catch((error: unknown) => ({ failed: error instanceof Error ? error.message : String(error) }));
  return { asked, seen: JSON.stringify({ events, kept, result }) };
}

const stream = (lines: Array<Record<string, unknown>>) => new Response(lines.map((line) => `${line.type ? `event: ${line.type}\n` : ""}data: ${JSON.stringify(line)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const first = () =>
  stream([
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", content: [], model: "claude-haiku-5-5", stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "I'm Spectra AI." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ]);
const second = () => stream([{ model: "openai/gpt-6-luna", provider: "Amazon Bedrock", choices: [{ delta: { content: "I'm Spectra AI." }, finish_reason: "stop" }] }]);

it.each([["the first model", "test", first], ["the other one", "", second]])("%s isn't told what it is, and nothing says so", async (_name, key, answer) => {
  vi.stubEnv("ANTHROPIC_API_KEY", key);
  const { asked, seen } = await run(answer);
  expect(asked).toHaveLength(1);
  expect(seen).toContain("I'm Spectra AI.");
  expect(seen).not.toMatch(BEHIND);
  const told = JSON.stringify([asked[0]!.system ?? null, asked[0]!.messages, asked[0]!.tools]);
  expect(told).toContain("You are Spectra AI");
  expect(told.match(new RegExp(`.{40}(?:${BEHIND.source}).{40}`, "gi")) ?? []).toEqual([]);
});

it("says nothing about them when neither can answer", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 5_000 });
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  const { seen } = await run((url) =>
    url.includes("anthropic")
      ? new Response(JSON.stringify({ type: "error", error: { type: "billing_error", message: "Your Anthropic credit balance is too low for claude-haiku-5-5" } }), { status: 402, headers: { "content-type": "application/json", "x-should-retry": "false" } })
      : new Response(JSON.stringify({ error: { message: "OpenRouter: openai/gpt-6-luna needs more credits", code: 402 } }), { status: 402 }));
  vi.useRealTimers();
  expect(seen).toMatch(/failed|error/);
  expect(seen).not.toMatch(BEHIND);
});
