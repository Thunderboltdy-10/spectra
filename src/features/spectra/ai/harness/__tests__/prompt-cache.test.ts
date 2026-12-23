import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBackend } from "../memory-backend";
import { createOpenRouterCaller, callSpectraModel, forgetRefusedCacheMarks, SILENT_THINKING_MS } from "../model";
import { DEFAULT_PERMISSION_PREFS } from "../permissions";
import { runHarness, type HarnessRunInput } from "../run";
import type { HarnessMessage } from "../types";

/*
 * What a model call costs depends on how much of it the provider has already
 * seen, from the first byte on. These tests read the requests as they are sent.
 */

type Part = { type: string; text?: string; prompt_cache_breakpoint?: { mode: string } };
type Sent = { model: string; tools?: unknown[]; messages: Array<{ role: string; content: string | Part[] }> };

const textOf = (content: string | Part[]) => (typeof content === "string" ? content : content.map((part) => part.text ?? `[${part.type}]`).join(""));
const isMarked = (message: Sent["messages"][number]) => typeof message.content !== "string" && message.content.some((part) => part.prompt_cache_breakpoint);
/** The request as the provider reads it: the marks are not part of its words. */
const words = (body: Sent) => [JSON.stringify(body.tools ?? []), ...body.messages.map((message) => `${message.role}:${textOf(message.content)}`)];
/** Up to where a request is marked, as words: what the provider keeps for a later one. */
const kept = (body: Sent) => body.messages.flatMap((message, index) => (isMarked(message) ? [words(body).slice(0, index + 2).join("\n")] : []));

const sse = (lines: unknown[], comment = "") =>
  new Response(`${comment}${lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join("")}data: [DONE]\n\n`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
const says = (content: string) => sse([{ choices: [{ delta: { content }, finish_reason: "stop" }] }]);
const calls = (id: string, name: string, args = "{}") =>
  sse([
    { choices: [{ delta: { reasoning_details: [{ type: "reasoning.encrypted", index: 0, data: `thought-${id}` }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: args } }] }, finish_reason: "tool_calls" }] },
  ]);

function provider(replies: Array<Response | ((body: Sent) => Response)>) {
  const bodies: Sent[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Sent;
    bodies.push(body);
    const reply = replies.shift()!;
    return typeof reply === "function" ? reply(body) : reply;
  });
  return bodies;
}

const run = (input: Partial<HarnessRunInput> & { prompt: string }) =>
  runHarness({
    runId: "r1",
    backend: new MemoryBackend(),
    signal: new AbortController().signal,
    environment: { now: Date.UTC(2026, 11, 1, 9) },
    permissions: DEFAULT_PERMISSION_PREFS,
    titleWriter: null,
    compactor: null,
    sink: { emit: () => undefined, checkpoint: async () => undefined },
    ...input,
  });

beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", "test");
  vi.stubEnv("SPECTRA_MODEL_ID", "openai/gpt-6-luna");
  vi.stubEnv("SPECTRA_FALLBACK_MODEL_ID", "");
  vi.stubEnv("SPECTRA_MODEL_PROVIDER", "amazon-bedrock");
  vi.stubEnv("SPECTRA_FALLBACK_PROVIDERS", "azure");
  vi.stubEnv("SPECTRA_REASONING_PROFILE", "medium");
  forgetRefusedCacheMarks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("what the provider has already seen", () => {
  it("shares the instructions between two people, whatever the time, page or notes", async () => {
    const bodies = provider([says("Hi Ana"), says("Hi Ben")]);
    await run({ prompt: "Hello", environment: { now: Date.UTC(2026, 11, 1, 9), user: { name: "Ana", role: "student" }, memory: { about: "Likes maths", preferences: "", topics: [] } } });
    await run({ prompt: "Good morning", environment: { now: Date.UTC(2026, 11, 2, 10), user: { name: "Ben", role: "teacher" }, page: "Library" } });
    expect(kept(bodies[0]!)).toHaveLength(1);
    expect(kept(bodies[1]!)[0]).toBe(kept(bodies[0]!)[0]);
    expect(kept(bodies[0]!)[0]).not.toContain("Ana");
    expect(kept(bodies[0]!)[0]).not.toContain("2026");
    expect(textOf(bodies[1]!.messages[1]!.content)).toContain("Ben");
  });

  it("finds the conversation again in the thread's next run, though the environment changed", async () => {
    const bodies = provider([says("three"), says("four")]);
    const history: HarnessMessage[] = [
      { role: "user", content: "one?" }, { role: "assistant", content: "one" },
      { role: "user", content: "two?" }, { role: "assistant", content: "two" },
    ];
    await run({ prompt: "three?", history, environment: { now: Date.UTC(2026, 11, 1, 9), page: "Home" } });
    await run({
      prompt: "four?", environment: { now: Date.UTC(2026, 11, 1, 9, 12), page: "Library" },
      history: [...history, { role: "user", content: "three?" }, { role: "assistant", content: "three" }],
    });
    // The newest place the first run left is a place the second one looks.
    const left = kept(bodies[0]!).at(-1)!;
    expect(left).toContain("user:two?");
    expect(kept(bodies[1]!)).toContain(left);
    expect(words(bodies[1]!).join("\n").startsWith(left)).toBe(true);
    // Three marks of ours leave room for the provider's own at the end.
    expect(bodies.map((body) => body.messages.filter(isMarked).length)).toEqual([3, 3]);
    // The environment stands between the conversation and the request.
    expect(bodies[1]!.messages.slice(-2).map((message) => message.role)).toEqual(["system", "user"]);
  });

  it("starts every turn of a run with exactly what the last one sent, a change on the way included", async () => {
    const bodies = provider([calls("c1", "list_library"), calls("c2", "list_library", '{"type":"document"}'), says("Done")]);
    let asked = 0;
    await run({
      prompt: "What do I have?", history: [{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello" }],
      environment: { now: Date.UTC(2026, 11, 1, 9), bridge: "offline" },
      refreshEnvironment: async () => (++asked === 1 ? { bridge: "online (laptop)" } : null),
    });
    expect(bodies).toHaveLength(3);
    for (const [before, after] of [[bodies[0]!, bodies[1]!], [bodies[1]!, bodies[2]!]] as const)
      expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages);
    expect(textOf(bodies[1]!.messages.at(-1)!.content)).toBe("[Spectra] The environment changed while you worked. This replaces what it said before:\nBridge: online (laptop)");
    // The reasoning before the note is still there after it.
    expect(JSON.stringify(bodies[2]!.messages)).toContain("thought-c1");
  });

  it("keeps a carried course guide in the same place from one run to the next", async () => {
    const bodies = provider([says("two"), says("three")]);
    const carriedReads = [{ name: "read_syllabus", arguments: JSON.stringify({ subject: "Physics HL" }) }];
    const history: HarnessMessage[] = [{ role: "user", content: "one?" }, { role: "assistant", content: "one" }];
    await run({ prompt: "two?", history, carriedReads });
    await run({ prompt: "three?", carriedReads, history: [...history, { role: "user", content: "two?" }, { role: "assistant", content: "two" }] });
    expect(bodies[0]!.messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "tool", "assistant", "system", "user"]);
    const shared = bodies[0]!.messages.findIndex((message, index) => index > 0 && message.role === "system");
    expect(words(bodies[1]!).slice(0, shared + 1)).toEqual(words(bodies[0]!).slice(0, shared + 1));
  });
});

describe("cache marks", () => {
  const tools = [{ type: "function" as const, function: { name: "look", description: "", parameters: {} } }];
  const messages: HarnessMessage[] = [
    { role: "system", content: "Instructions" },
    { role: "user", content: [{ type: "text", text: "See this" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA" } }] },
    { role: "assistant", content: "Seen" },
    { role: "system", content: "Now: Monday" },
    { role: "user", content: "And?" },
  ];
  const ask = (more: Partial<Parameters<ReturnType<typeof createOpenRouterCaller>>[0]> = {}) =>
    createOpenRouterCaller()({ messages, tools, toolChoice: "auto", signal: new AbortController().signal, onText: () => undefined, onRetry: () => undefined, ...more });

  it("mark the words of a message with a picture, and nothing of a one-off call", async () => {
    const bodies = provider([says("ok"), says("Title")]);
    await ask();
    expect(bodies[0]!.messages[1]!.content).toEqual([
      { type: "text", text: "See this", prompt_cache_breakpoint: { mode: "explicit" } },
      { type: "image_url", image_url: { url: "data:image/png;base64,AA" } },
    ]);
    await callSpectraModel({ messages: [{ role: "system", content: "Name it" }, { role: "user", content: "Cells" }], signal: new AbortController().signal });
    expect(JSON.stringify(bodies[1])).not.toContain("prompt_cache_breakpoint");
  });

  it.each([
    ["openai/gpt-5.4-mini", false],
    ["openai/gpt-5.5", false],
    ["openai/gpt-5.6", true],
    ["openai/gpt-6.1-sol", true],
    ["openai/gpt-4o", false],
  ])("go only to a model that takes them: %s %s", async (model, takes) => {
    vi.stubEnv("SPECTRA_MODEL_ID", model);
    const bodies = provider([says("ok")]);
    await ask();
    expect(JSON.stringify(bodies[0]).includes("prompt_cache_breakpoint")).toBe(takes);
  });

  it("give another maker's model all its instructions at the start", async () => {
    vi.stubEnv("SPECTRA_MODEL_ID", "deepseek/deepseek-v4");
    const bodies = provider([says("ok")]);
    await ask();
    expect(bodies[0]!.messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(bodies[0]!.messages[0]!.content).toBe("Instructions\n\nNow: Monday");
  });

  it("never fail a run: a provider that refuses them gets the request without, from then on", async () => {
    const refusal = () => new Response("Unknown parameter: prompt_cache_breakpoint", { status: 400 });
    const bodies = provider([refusal(), says("ok"), says("again")]);
    expect((await ask()).text).toBe("ok");
    await ask();
    expect(bodies.map((body) => JSON.stringify(body).includes("prompt_cache_breakpoint"))).toEqual([true, false, false]);
  });

  it("stay when something else was wrong with the request", async () => {
    vi.stubEnv("SPECTRA_ALLOW_PROVIDER_FALLBACKS", "false");
    const bad = () => new Response("Bad request", { status: 400 });
    const bodies = provider([bad(), bad(), says("ok")]);
    await expect(ask()).rejects.toThrow();
    await ask();
    expect(bodies.map((body) => JSON.stringify(body).includes("prompt_cache_breakpoint"))).toEqual([true, false, true]);
  });
});

describe("a model that thinks in silence", () => {
  it("counts as working while the provider says so, but not for ever", async () => {
    let clock = Date.UTC(2026, 11, 1);
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const alive = vi.fn();
    const waiting = new ReadableStream<Uint8Array>({
      pull(controller) {
        clock += 60_000;
        if (clock - Date.UTC(2026, 11, 1) <= SILENT_THINKING_MS + 5 * 60_000) return controller.enqueue(new TextEncoder().encode(": OPENROUTER PROCESSING\n\n"));
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
        controller.close();
      },
    });
    provider([new Response(waiting, { status: 200, headers: { "content-type": "text/event-stream" } })]);
    await createOpenRouterCaller()({
      messages: [{ role: "user", content: "hi" }], tools: [], toolChoice: "auto", signal: new AbortController().signal,
      onText: () => undefined, onRetry: () => undefined, onAlive: alive,
    });
    vi.mocked(Date.now).mockRestore();
    // A few minutes of comments, then only the answer itself.
    expect(alive.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(alive.mock.calls.length).toBeLessThanOrEqual(SILENT_THINKING_MS / 60_000 + 1);
  });
});
