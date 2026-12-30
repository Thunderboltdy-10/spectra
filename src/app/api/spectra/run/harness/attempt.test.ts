import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recordProviderUsage } from "@/features/spectra/ai/run-usage";

/*
 * One attempt, with every store mocked: what it does with the user's chosen
 * agent and with the thread's title.
 */

const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
const modelCalls: unknown[] = [];
/** The small calls beside the reply, by title. */
const smallCalls: string[] = [];
let needsTitle = false;
let failing: string[] = [];
let replies: Array<{ text: string; toolCalls: Array<{ id: string; name: string; arguments: string }> }> = [];
let onModelCall: () => void = () => undefined;

vi.mock("./io", async (importOriginal) => {
  const original = await importOriginal<typeof import("./io")>();
  const handle = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (failing.includes(name)) throw new Error("Value is too large (1.2 MiB > maximum size 1 MiB)");
    switch (name) {
      case "spectraArtifacts:getAgentRuntime":
        return null;
      case "spectraRuns:get":
        return {
          run: { status: "running", sourceSurface: "chat", userPrompt: "Help", threadId: "thread-1", executionId: "exec-1" },
          cards: [{ _id: "card-1", runId: "run-1", status: "failed", title: "Agent unavailable", variant: "status", actions: [], updatedAt: 1 }],
          operations: [],
        };
      case "spectraThreads:listMessages":
        return { messages: [] };
      case "spectraThreads:getSummary":
        return { needsTitle };
      case "spectraMemory:head":
        return { enabled: true, about: "", preferences: "", topics: [] };
      case "bridge:devices":
      case "accountPreferences:layers":
        return [];
      default:
        return null;
    }
  };
  return { ...original, query: handle, mutate: handle, act: handle };
});

vi.mock("@/features/spectra/ai/harness/model", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/features/spectra/ai/harness/model")>();
  return {
    ...original,
    createOpenRouterCaller: () => async (input: { onText?: (delta: string) => void }) => {
      modelCalls.push(1);
      recordProviderUsage({ prompt_tokens: 100, completion_tokens: 10 }, { model: "m" });
      onModelCall();
      const reply = replies.shift();
      if (reply) input.onText?.(reply.text);
      return reply ?? { text: "Hi", toolCalls: [] };
    },
    callSpectraModel: async (request: { title: string }) => {
      smallCalls.push(request.title);
      recordProviderUsage({ prompt_tokens: 20, completion_tokens: 5 }, { model: "m" });
      return { text: '{"caption":"Answered","thread_title":"Cell division"}', toolCalls: [] };
    },
    spectraModelContextWindow: async () => 200_000,
  };
});

const params = {
  actorClerkId: "user_1",
  runId: "run-1",
  resultCardId: "card-1",
  executionId: "exec-1",
  workerId: "test",
  prompt: "Help",
  surface: "chat" as const,
  threadId: "thread-1",
};

beforeEach(() => {
  calls.length = 0;
  modelCalls.length = 0;
  smallCalls.length = 0;
  needsTitle = false;
  failing = [];
  replies = [];
  onModelCall = () => undefined;
});
afterEach(() => vi.restoreAllMocks());

// The whole harness loads with it, which can take longer than one test may on a busy machine.
beforeAll(async () => {
  await import("./attempt");
}, 90_000);

describe("thread titles", () => {
  it("keeps the relay session through an automatic worker handoff", async () => {
    const { resumePayload } = await import("./attempt");
    expect(resumePayload({ ...params, mode: "start", relayId: "dispatch-1" })).toMatchObject({ mode: "resume", relayId: "dispatch-1" });
  });

  it("names a thread that still needs it from a resumed attempt", async () => {
    needsTitle = true;
    const { runHarnessAttempt } = await import("./attempt");
    await runHarnessAttempt({ ...params, mode: "resume" }, () => undefined);
    expect(calls.find((call) => call.name === "spectraThreads:applyGeneratedMetadata")?.args).toMatchObject({
      threadId: "thread-1", runId: "run-1", executionId: "exec-1", title: "Cell division",
    });
  });

  it("never asks for a title the thread already has", async () => {
    const { runHarnessAttempt } = await import("./attempt");
    await runHarnessAttempt({ ...params, mode: "start" }, () => undefined);
    expect(calls.some((call) => call.name === "spectraThreads:applyGeneratedMetadata")).toBe(false);
  });
});

describe("what a run spent", () => {
  const usageOf = (name: string) => calls.filter((call) => call.name === name).map((call) => (call.args.usage as { providerCalls?: number } | undefined)?.providerCalls);

  it("reports what came after the reply's own status, and nothing twice", async () => {
    const { runHarnessAttempt } = await import("./attempt");
    // The notes are read again after the reply, which is one call more.
    await runHarnessAttempt({ ...params, prompt: "I moved to Physics HL this week", mode: "start" }, () => undefined);
    expect(usageOf("spectraRuns:updateStatus").at(-1)).toBe(1);
    expect(usageOf("spectraRuns:reportUsage")).toEqual([2]);
    calls.length = 0;
    await runHarnessAttempt({ ...params, mode: "start" }, () => undefined);
    expect(usageOf("spectraRuns:reportUsage")).toEqual([]);
  });

  /** A worker that has used its time after one round of tools. */
  const longRun = () => {
    const now = Date.now;
    let ahead = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now() + ahead);
    replies = [{ text: "", toolCalls: [{ id: "c1", name: "no_such_tool", arguments: "{}" }] }];
    onModelCall = () => {
      ahead = 240_000;
    };
  };

  it("reports a worker's share before it hands the run on", async () => {
    longRun();
    const { runHarnessAttempt } = await import("./attempt");
    await runHarnessAttempt({ ...params, mode: "start", scheduled: true }, () => undefined);
    const names = calls.map((call) => call.name);
    expect(usageOf("spectraRuns:reportUsage")).toEqual([1]);
    expect(names.indexOf("spectraRuns:reportUsage")).toBeLessThan(names.indexOf("spectraHarness:handoff"));
  });

  it("stops instead of handing on when its progress can't be saved", async () => {
    longRun();
    failing = ["spectraHarness:saveCheckpoint"];
    const { runHarnessAttempt } = await import("./attempt");
    await runHarnessAttempt({ ...params, mode: "start", scheduled: true }, () => undefined);
    // The next worker would begin from an older save and do the same again, without end.
    expect(calls.some((call) => call.name === "spectraHarness:handoff")).toBe(false);
    expect(calls.findLast((call) => call.name === "spectraRuns:updateStatus")?.args).toMatchObject({ status: "failed", retryable: true });
  });
});

describe("the state a run saves", () => {
  it("always fits its row, in bytes, and keeps the newest results longest", async () => {
    const { storableState } = await import("./attempt");
    const { emptyLoopState } = await import("@/features/spectra/ai/harness/loop");
    const call = (index: number) => [
      { role: "assistant" as const, content: "", tool_calls: [{ id: `c${index}`, type: "function" as const, function: { name: "write", arguments: JSON.stringify({ text: "字".repeat(9_000) }) } }] },
      { role: "tool" as const, tool_call_id: `c${index}`, content: `${index} ${"字".repeat(9_000)}` },
    ];
    const state = emptyLoopState([{ role: "user", content: "Help" }, ...Array.from({ length: 60 }, (_, index) => call(index)).flat()]);
    const saved = storableState(state);
    expect(Buffer.byteLength(JSON.stringify(saved))).toBeLessThanOrEqual(900_000);
    expect(saved.messages).toHaveLength(state.messages.length);
    expect(saved.messages.at(-1)).toEqual(state.messages.at(-1));
    for (const message of saved.messages)
      if (message.role === "assistant") for (const made of message.tool_calls ?? []) expect(() => JSON.parse(made.function.arguments)).not.toThrow();
    // A small one is saved as it is.
    const small = emptyLoopState([{ role: "user", content: "Help" }]);
    expect(storableState(small)).toEqual(JSON.parse(JSON.stringify(small)));
  });
});

describe("the notes after a reply", () => {
  it("are caught up on for what a person wrote, not for what a schedule asked", async () => {
    const { runHarnessAttempt } = await import("./attempt");
    const said = { ...params, prompt: "I moved to Physics HL this week", mode: "start" as const, scheduled: true };
    await runHarnessAttempt(said, () => undefined);
    expect(smallCalls).toContain("Spectra memory");
    smallCalls.length = 0;
    await runHarnessAttempt({ ...said, origin: "schedule" }, () => undefined);
    expect(smallCalls).not.toContain("Spectra memory");
  });
});

describe("a schedule's run", () => {
  it("says how it ended to its schedule, asks nobody, and is handed to no agent", async () => {
    const { runHarnessAttempt } = await import("./attempt");
    await runHarnessAttempt({ ...params, mode: "start", scheduled: true, origin: "schedule" }, () => undefined);
    const names = calls.map((call) => call.name);
    // After the reply is saved, because that is what is kept.
    expect(names.indexOf("schedules:report")).toBeGreaterThan(names.indexOf("spectraThreads:appendMessage"));
    expect(calls.find((call) => call.name === "schedules:report")?.args).toMatchObject({ threadId: "thread-1" });
    expect(names.some((name) => name.startsWith("agents:"))).toBe(false);
    calls.length = 0;
    await runHarnessAttempt({ ...params, mode: "start", scheduled: true }, () => undefined);
    expect(calls.some((call) => call.name.startsWith("schedules:"))).toBe(false);
  });

  it("answers with what it closed with, not with what it said on the way", async () => {
    const { runHarnessAttempt } = await import("./attempt");
    const onTheWay = () => [{ text: "I'm checking your calendar.", toolCalls: [{ id: "c1", name: "no_such_tool", arguments: "{}" }] }, { text: "Two things are due.", toolCalls: [] }];
    const saved = () => calls.find((call) => call.name === "spectraThreads:appendMessage" && call.args.role === "assistant")?.args.content;
    replies = onTheWay();
    await runHarnessAttempt({ ...params, mode: "start", scheduled: true, origin: "schedule" }, () => undefined);
    expect(saved()).toBe("Two things are due.");
    calls.length = 0;
    replies = onTheWay();
    await runHarnessAttempt({ ...params, mode: "start" }, () => undefined);
    expect(saved()).toBe("I'm checking your calendar.\n\nTwo things are due.");
  });
});

describe("an explicit agent that cannot run", () => {

  it("fails the run with AI_AGENT_UNAVAILABLE and no retry", async () => {
    const { runHarnessAttempt } = await import("./attempt");
    const events: Array<Record<string, unknown>> = [];
    await runHarnessAttempt(
      {
        actorClerkId: "user_1",
        runId: "run-1",
        resultCardId: "card-1",
        executionId: "exec-1",
        workerId: "test",
        prompt: "Help",
        surface: "chat",
        threadId: "thread-1",
        agentId: "agent-gone",
        mode: "start",
      },
      (event) => events.push(event as Record<string, unknown>),
    );
    expect(modelCalls).toHaveLength(0);
    const failed = calls.find((call) => call.name === "spectraRuns:updateStatus")?.args;
    expect(failed).toMatchObject({ status: "failed", retryable: false, resultActions: [], resultTitle: "Agent unavailable" });
    expect(String(failed?.error)).toMatch(/^AI_AGENT_UNAVAILABLE: /);
    expect(events.find((event) => event.type === "error")).toMatchObject({
      code: "AI_AGENT_UNAVAILABLE",
      message: expect.stringContaining("switch back to Auto"),
    });
    expect(calls.some((call) => call.name === "spectraRuns:setAgentRouting")).toBe(false);
  });
});
