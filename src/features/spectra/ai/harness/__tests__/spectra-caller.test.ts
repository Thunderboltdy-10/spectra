import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetBackend } from "../backends";
import { MemoryBackend } from "../memory-backend";
import { DEFAULT_PERMISSION_PREFS } from "../permissions";
import { runHarness, type HarnessEvent, type HarnessRunInput } from "../run";
import { withoutReasoning, type Talk } from "../talk";
import { openTalk, type KeptPiece } from "../talk-store";
import type { HarnessMessage } from "../types";

/*
 * Spectra AI answers with its first model and falls over to the other one
 * (docs/ai/HARNESS.md, "Which model answers"). The streams are recorded; what
 * is read here is what is sent.
 */

const gateway = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, open: true }));
vi.mock("@/lib/connectors/gateway", () => ({
  connectorGateway: async (_operation: string, payload: Record<string, unknown>) => {
    gateway.calls.push(payload);
    return payload.action === "ask" ? { open: gateway.open } : null;
  },
}));

type Block = { type: string; text?: string; thinking?: string; tool_use_id?: string; id?: string; content?: unknown; cache_control?: unknown };
type Body = { model: string; system: Block[]; tools: Array<{ name: string; eager_input_streaming?: boolean }>; messages: Array<{ role: string; content: string | Block[] }>; thinking: unknown; output_config: { effort: string } };

const FIRST = "https://api.anthropic.com/v1/messages";
const events = (lines: Array<Record<string, unknown>>) =>
  new Response(lines.map((line) => `event: ${line.type}\ndata: ${JSON.stringify(line)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_test" } });
let thoughts = 0;
const begins = { type: "message_start", message: { id: "msg", type: "message", role: "assistant", content: [], model: "m", stop_reason: null, usage: { input_tokens: 100, cache_read_input_tokens: 50, cache_creation_input_tokens: 10, output_tokens: 1 } } };
const thinks = () => {
  thoughts += 1;
  return [
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: `thought ${thoughts}` } },
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: `sig-${thoughts}` } },
    { type: "content_block_stop", index: 0 },
  ];
};
const ends = (stop_reason: string, more = {}) => [{ type: "message_delta", delta: { stop_reason, ...more }, usage: { output_tokens: 20, output_tokens_details: { thinking_tokens: 5 } } }, { type: "message_stop" }];
const says = (text: string) => () =>
  events([begins, ...thinks(), { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 1, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 1 }, ...ends("end_turn")]);
const calls = (id: string, name: string, args = "{}") => () =>
  events([
    begins,
    ...thinks(),
    { type: "content_block_start", index: 1, content_block: { type: "tool_use", id, name, input: {} } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: args.slice(0, 3) } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: args.slice(3) } },
    { type: "content_block_stop", index: 1 },
    ...ends("tool_use"),
  ]);
const refuses = (status: number, type: string, details?: Record<string, unknown>) => () =>
  new Response(JSON.stringify({ type: "error", error: { type, message: "words that change", ...(details ? { details } : {}) } }), { status, headers: { "content-type": "application/json", "request-id": "req_no", "x-should-retry": "false" } });

/** The other model, as OpenRouter streams it. */
const luna = (delta: Record<string, unknown>, finish_reason: string) =>
  new Response(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
const lunaSays = (content: string) => () => luna({ content }, "stop");
const lunaCalls = (id: string, name: string, args = "{}") => () => luna({ tool_calls: [{ index: 0, id, function: { name, arguments: args } }] }, "tool_calls");

function models(first: Array<() => Response>, second: Array<() => Response> = []) {
  const asked: Body[] = [];
  const other: Array<{ messages: HarnessMessage[] }> = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (String(url).startsWith(FIRST)) {
      asked.push(body);
      const next = first.shift();
      if (!next) throw new Error("Nobody expected another request to the first model.");
      return next();
    }
    other.push(body);
    const next = second.shift();
    if (!next) throw new Error("Nobody expected a request to the other model.");
    return next();
  });
  return { asked, other };
}

/** A chat over several messages: what is kept between them is what the app keeps. */
function chat() {
  let rows: KeptPiece[] = [];
  const said: Array<{ role: "user" | "assistant"; content: string; runId: string }> = [];
  const shelf = {
    load: async () => rows,
    save: async (after: number, pieces: ArrayBuffer[]) => {
      rows = [...rows.filter((row) => row.seq <= after), ...pieces.map((sealed, part) => ({ seq: after + 1, part, parts: pieces.length, through: Date.now(), sealed }))];
      return { kept: pieces.length > 0 };
    },
  };
  let number = 0;
  return {
    rows: () => rows,
    said,
    talk: async () => (await openTalk("thread", shelf)).talk,
    send: async (prompt: string, more: Partial<HarnessRunInput> = {}) => {
      const runId = `r${(number += 1)}`;
      const kept = await openTalk("thread", shelf);
      const last = kept.talk ? said.findLastIndex((message) => message.runId === kept.talk!.run) : -1;
      const events: HarnessEvent[] = [];
      const result = await runHarness({
        runId,
        prompt,
        backend: new MemoryBackend(),
        signal: new AbortController().signal,
        environment: { now: Date.UTC(2026, 11, 1, 9 + number) },
        permissions: DEFAULT_PERMISSION_PREFS,
        titleWriter: null,
        compactor: null,
        history: said.map(({ role, content }) => ({ role, content }) as HarnessMessage),
        sink: { emit: (event) => void events.push(event), checkpoint: async () => undefined },
        talk: { kept: kept.talk, since: last < 0 ? null : said.slice(last + 1).map(({ role, content }) => ({ role, content }) as HarnessMessage), save: kept.save },
        ...more,
      });
      said.push({ role: "user", content: prompt, runId }, { role: "assistant", content: result.state.text, runId });
      return { result, events, text: result.state.text };
    },
  };
}

/** A request without the marks for the cache, which are no part of what the reasoning is bound to. */
const words = (body: Body) => body.messages.map((message) => JSON.stringify({ role: message.role, content: typeof message.content === "string" ? message.content : message.content.map(({ cache_control: _mark, ...block }) => block) }));
const onlyGrows = (bodies: Body[]) => {
  for (let index = 1; index < bodies.length; index += 1) {
    const [before, after] = [bodies[index - 1]!, bodies[index]!];
    expect(JSON.stringify(after.system)).toBe(JSON.stringify(before.system));
    expect(JSON.stringify(after.tools)).toBe(JSON.stringify(before.tools));
    expect(words(after).slice(0, words(before).length)).toEqual(words(before));
  }
};
const blocks = (body: Body) => body.messages.flatMap((message) => (typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content));
const thinking = (body: Body) => blocks(body).flatMap((block) => (block.type === "thinking" ? [block.thinking] : []));

beforeEach(() => {
  thoughts = 0;
  gateway.calls = [];
  gateway.open = true;
  forgetBackend();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-first");
  vi.stubEnv("OPENROUTER_API_KEY", "test-other");
  vi.stubEnv("SPECTRA_MODEL_ID", "openai/gpt-6-luna");
  vi.stubEnv("SPECTRA_MODEL_PROVIDER", "OpenAI");
  vi.stubEnv("SPECTRA_REASONING_PROFILE", "medium");
  vi.stubEnv("SPECTRA_ALLOW_PROVIDER_FALLBACKS", "false");
  vi.stubEnv("SPECTRA_MASTER_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the first model answers", () => {
  it("is asked the way its maker takes it", async () => {
    const { asked } = models([says("Hello.")]);
    const { text } = await chat().send("Hi", { runtime: { reasoning: "high" } });
    expect(text).toBe("Hello.");
    const body = asked[0]!;
    expect(body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 128_000, stream: true, thinking: { type: "adaptive", display: "summarized" }, output_config: { effort: "high" } });
    expect(body.tools.every((tool) => tool.eager_input_streaming)).toBe(true);
    expect(body.tools.map((tool) => tool.name)).toEqual([...body.tools.map((tool) => tool.name)].sort((a, b) => a.localeCompare(b)));
    // The environment comes after the person has spoken, as a system message.
    expect(body.messages.map((message) => message.role)).toEqual(["user", "system"]);
    expect(body.system.at(-1)!.cache_control).toEqual({ type: "ephemeral" });
    expect(blocks(body).filter((block) => block.cache_control).length).toBeLessThanOrEqual(3);
  });

  it("keeps its reasoning from step to step and from message to message, and only ever adds at the end", async () => {
    const { asked } = models([calls("toolu_1", "list_library"), says("You have nothing yet."), says("Still nothing."), says("Bye.")]);
    const talk = chat();
    await talk.send("What have I got?");
    await talk.send("And now?");
    await talk.send("Thanks");
    expect(asked).toHaveLength(4);
    onlyGrows(asked);
    expect(asked.map((body) => thinking(body))).toEqual([[], ["thought 1"], ["thought 1", "thought 2"], ["thought 1", "thought 2", "thought 3"]]);
    // Only what is new of the environment is told again.
    const told = asked[3]!.messages.filter((message) => message.role === "system").map((message) => String(message.content).length);
    expect(told[1]!).toBeLessThan(told[0]!);
  });

  it("keeps what is kept locked", async () => {
    models([says("The secret word is marmalade.")]);
    const talk = chat();
    await talk.send("Say it");
    const bytes = Buffer.concat(talk.rows().map((row) => Buffer.from(row.sealed)));
    expect(bytes.length).toBeGreaterThan(50);
    expect(bytes.toString("latin1")).not.toContain("marmalade");
    vi.stubEnv("SPECTRA_MASTER_ENCRYPTION_KEY", Buffer.alloc(32, 8).toString("base64"));
    expect(await talk.talk()).toBeNull();
  });

  it("gives a call back to the loop as it was written, so one that isn't JSON is refused and never guessed at", async () => {
    const { asked } = models([calls("toolu_1", "list_library", '{"place": "x'), says("Sorry.")]);
    const { result } = await chat().send("Look");
    expect(result.status).toBe("completed");
    const answer = blocks(asked[1]!).find((block) => block.type === "tool_result");
    expect(String(answer?.content)).toMatch(/JSON/i);
  });

  it("starts anew when the instructions or tools changed, without the reasoning that was bound to them", async () => {
    const { asked } = models([says("One."), says("Two.")]);
    const talk = chat();
    await talk.send("First");
    const kept = (await talk.talk())!;
    const { talk: changed } = { talk: { ...kept, under: "other" } as Talk };
    await talk.send("Second", { talk: { kept: changed, since: [], save: async () => undefined } });
    expect(thinking(asked[1]!)).toEqual([]);
    expect(JSON.stringify(asked[1]!.messages)).toContain("One.");
  });
});

describe("when it can't answer", () => {
  it.each([
    ["no credit", refuses(402, "billing_error"), "credit"],
    ["a spending limit", refuses(429, "rate_limit_error", { error_code: "enforced_spend_limit_reached" }), "spend_limit"],
    ["too many requests", refuses(429, "rate_limit_error"), "busy"],
    ["overloaded", refuses(529, "overloaded_error"), "outage"],
    ["a key it doesn't take", refuses(401, "authentication_error"), "key"],
  ])("goes on with the other model: %s", async (_name, reply, reason) => {
    const { asked, other } = models([reply], [lunaCalls("call_1", "list_library"), lunaSays("Here you are.")]);
    const { text, events } = await chat().send("What have I got?");
    expect(text).toBe("Here you are.");
    // Once moved, the run stays there.
    expect([asked.length, other.length]).toEqual([1, 2]);
    expect(gateway.calls.filter((call) => call.action === "failed")).toMatchObject([{ reason }]);
    expect(JSON.stringify(events)).not.toMatch(/anthropic|haiku|openrouter|luna|credit/i);
  });

  it("takes back what was streamed, and runs nothing twice", async () => {
    const half = () => events([begins, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Half a sen" } }]);
    const { asked } = models([half, half], [lunaSays("A whole sentence.")]);
    const { text } = await chat().send("Go");
    expect(asked).toHaveLength(2);
    expect(text).toBe("A whole sentence.");
  });

  it("lets the other model answer what it declines", async () => {
    const { other } = models([() => events([begins, ...ends("refusal", { stop_details: { type: "refusal", category: "bio", explanation: null } })])], [lunaSays("Mitosis has four phases.")]);
    const { text } = await chat().send("Explain mitosis");
    expect(text).toBe("Mitosis has four phases.");
    expect(other).toHaveLength(1);
    // That is about one request: it isn't left alone for it.
    expect(gateway.calls.some((call) => call.action === "failed")).toBe(false);
  });

  it("sends the words again without the reasoning when that isn't taken back", async () => {
    const { asked, other } = models([says("One."), refuses(400, "invalid_request_error"), says("Two.")]);
    const talk = chat();
    await talk.send("First");
    const { text } = await talk.send("Second");
    expect(text).toBe("Two.");
    expect(other).toHaveLength(0);
    expect(thinking(asked[1]!)).toHaveLength(1);
    expect(thinking(asked[2]!)).toHaveLength(0);
  });

  it("isn't asked while it is left alone", async () => {
    gateway.open = false;
    const { asked, other } = models([], [lunaSays("Hello.")]);
    expect((await chat().send("Hi")).text).toBe("Hello.");
    expect([asked.length, other.length]).toEqual([0, 1]);
  });

  it("isn't there without a key: everything runs as before, and nothing is asked or kept", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { asked } = models([], [lunaSays("Hello.")]);
    const talk = chat();
    expect((await talk.send("Hi")).text).toBe("Hello.");
    expect(asked).toHaveLength(0);
    expect(gateway.calls).toEqual([]);
    expect(talk.rows()).toEqual([]);
  });

  it("goes on with its reasoning once it is back, with what the other one said in between", async () => {
    const { asked } = models([says("One."), calls("toolu_a", "list_library"), refuses(529, "overloaded_error"), says("Four.")], [lunaCalls("call:odd/1", "list_library"), lunaSays("Two."), lunaSays("Three.")]);
    const talk = chat();
    await talk.send("First");
    await talk.send("Second");
    gateway.open = false;
    forgetBackend();
    await talk.send("Third");
    gateway.open = true;
    forgetBackend();
    await talk.send("Fourth");
    const last = asked.at(-1)!;
    onlyGrows([asked[0]!, asked[1]!, asked[2]!, last]);
    expect(thinking(last)).toEqual(["thought 1", "thought 2"]);
    const all = JSON.stringify(last.messages);
    for (const word of ["One.", "Two.", "Third", "Three.", "Fourth"]) expect(all).toContain(word);
    expect(all.split("Two.")).toHaveLength(2);
    expect(all).toContain("call_odd_1");
  });
});

describe("runs that stop on the way", () => {
  it("waits for an answer and goes on from there, with one result for the question", async () => {
    const question = JSON.stringify({ question: "Which one?", options: ["Biology", "Physics"] });
    const { asked } = models([calls("toolu_q", "ask_user", question), says("Physics it is.")]);
    let kept: Talk | null = null;
    const input: HarnessRunInput = {
      runId: "r1",
      prompt: "Help me revise",
      backend: new MemoryBackend(),
      signal: new AbortController().signal,
      environment: { now: Date.UTC(2026, 11, 1, 9) },
      permissions: DEFAULT_PERMISSION_PREFS,
      titleWriter: null,
      compactor: null,
      sink: { emit: () => undefined, checkpoint: async () => undefined },
      talk: { kept: null, since: null, save: async (talk) => void (kept = talk) },
    };
    const paused = await runHarness(input);
    expect(paused.status).toBe("paused");
    const done = await runHarness({ ...input, resume: { state: JSON.parse(JSON.stringify(paused.state)), answer: { kind: "question", text: "Physics" } }, talk: { kept, since: null, save: async () => undefined } });
    expect(done.status).toBe("completed");
    onlyGrows(asked);
    const results = blocks(asked[1]!).filter((block) => block.type === "tool_result");
    expect(results).toHaveLength(1);
    expect(String(results[0]!.content)).toContain("Physics");
    expect(thinking(asked[1]!)).toEqual(["thought 1"]);
  });

  it("knows what was done before it was stopped", async () => {
    const stop = new AbortController();
    const { asked } = models([calls("toolu_1", "list_library"), () => { stop.abort(); throw new Error("stopped"); }, says("Going on.")]);
    const talk = chat();
    const { result } = await talk.send("Look", { signal: stop.signal });
    expect(result.status).toBe("stopped");
    await talk.send("Go on");
    const last = blocks(asked.at(-1)!);
    expect(last.filter((block) => block.type === "tool_result")).toHaveLength(1);
    expect(JSON.stringify(last)).not.toContain("Not run");
  });
});

it("has no words of its own in place of reasoning", () => {
  const steps = withoutReasoning([{ marks: [], message: { role: "assistant", content: [{ type: "thinking", thinking: "t", signature: "s" }, { type: "text", text: "Hi" }] } }]);
  expect(steps[0]!.message.content).toEqual([{ type: "text", text: "Hi" }]);
});
