import { afterEach, describe, expect, it, vi } from "vitest";
import { readOpenRouterAgentTurn, readOpenRouterResponse } from "../ai/openrouter-stream";
import { callSpectraModel } from "../ai/harness/model";
import { recordProviderUsage, runUsageSnapshot, withRunUsageLedger } from "../ai/run-usage";
import { openRouterParallelSearch } from "../sources/research/parallel-search";

function sse(chunks: string[]) {
  return new Response(new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENROUTER_API_KEY;
});

describe("run usage ledger", () => {
  it("counts every provider call in a run, including failed passes and web research", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      choices: [{ message: { content: "", annotations: [] } }],
      usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
    })));
    const snapshot = await withRunUsageLedger(async () => {
      // A pass that streamed usage and then failed: its tokens were billed.
      await expect(readOpenRouterAgentTurn(sse([
        'data: {"choices":[{"delta":{"content":"Photosynthesis turns"}}],"usage":{"prompt_tokens":1000,"completion_tokens":200}}\n\n',
        'data: {"error":{"message":"Internal Server Error"},"choices":[{"delta":{},"finish_reason":"error"}]}\n\n',
      ]))).rejects.toThrow("Internal Server Error");
      // The repair pass that succeeded.
      const repaired = await readOpenRouterResponse(sse([
        'data: {"choices":[{"delta":{"content":"{\\"decision\\":\\"answer\\",\\"finalResponse\\":\\"Done\\",\\"operations\\":[]}"}}],"usage":{"prompt_tokens":1100,"completion_tokens":50,"total_tokens":1150}}\n\n',
        "data: [DONE]\n\n",
      ]));
      await openRouterParallelSearch({ purpose: "Check", query: "photosynthesis" }, { maxResults: 3 });
      return runUsageSnapshot(repaired.usage);
    });
    expect(snapshot).toMatchObject({ promptTokens: 2140, completionTokens: 260, providerCalls: 3 });
    // The final pass's timing survives the merge.
    expect(snapshot).toHaveProperty("elapsedMs");
  });

  it("keeps what the provider stored for later requests, and a search under its own model with its fee", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      choices: [{ message: { content: "", annotations: [] } }],
      usage: { prompt_tokens: 40, completion_tokens: 10, cost: 0.0012 },
    })));
    const snapshot = await withRunUsageLedger(async () => {
      recordProviderUsage({ prompt_tokens: 1_000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 600, cache_write_tokens: 300 } }, { model: "m" });
      await openRouterParallelSearch({ purpose: "Check", query: "photosynthesis" }, { maxResults: 3 });
      return runUsageSnapshot<{ byModel?: Record<string, unknown> }>();
    });
    const entries = Object.values(snapshot!.byModel!);
    expect(entries[0]).toEqual({ source: "spectra", model: "m", input: 400, cachedInput: 600, cacheWrite: 300, output: 5, reasoning: 0, calls: 1 });
    // Without a model it had no price, so a search used to cost the month nothing.
    expect(entries[1]).toMatchObject({ billedAsReported: true, reportedCostMicros: 1_200, input: 40 });
    expect((entries[1] as { model: string }).model).not.toBe("unknown");
  });

  it("counts a stopped answer by its prompt and what it had written, once", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    const stop = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Photosynthesis turns light"}}]}\n\n'));
        stop.signal.addEventListener("abort", () => controller.error(stop.signal.reason));
      },
    }), { headers: { "content-type": "text/event-stream" } })));
    const snapshot = await withRunUsageLedger(async () => {
      await expect(callSpectraModel({
        messages: [{ role: "user", content: "x".repeat(3_500) }],
        signal: stop.signal,
        onText: () => stop.abort(),
      })).rejects.toThrow();
      return runUsageSnapshot();
    });
    expect(snapshot).toMatchObject({ providerCalls: 1, completionTokens: 8 });
    expect((snapshot as { promptTokens: number }).promptTokens).toBeGreaterThanOrEqual(1_000);
  });

  it("counts nothing for a request the provider refused", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 401 })));
    const snapshot = await withRunUsageLedger(async () => {
      await expect(callSpectraModel({ messages: [{ role: "user", content: "Hi" }], signal: new AbortController().signal })).rejects.toThrow();
      return runUsageSnapshot();
    });
    expect(snapshot).toBeUndefined();
  });

  it("records nothing outside a run", async () => {
    await readOpenRouterResponse(sse([
      'data: {"choices":[{"delta":{"content":"{}"}}],"usage":{"prompt_tokens":5,"completion_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ]));
    expect(runUsageSnapshot()).toBeUndefined();
  });
});
