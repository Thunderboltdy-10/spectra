import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fingerprint } from "@/features/spectra/code/go-ahead";

/*
 * A message sent while a run waits or works joins that run instead of
 * starting another, with its files; a chosen agent that cannot run is a
 * typed error, never a silent fallback to Auto.
 */

type Call = { name: string; args: Record<string, unknown> };
const calls: Call[] = [];
let joinable: unknown = null;
let agentRuntime: unknown = { agentId: "agent-1" };

vi.mock("@/lib/auth-server", () => ({ requireActor: async () => ({ clerkId: "user_1", accountId: "account_1" }) }));

const computer = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("@/features/spectra/code/github-server", async (importOriginal) => ({ ...(await importOriginal<object>()), askComputer: computer.ask }));

vi.mock("@/features/spectra/compute/files/attachment-preprocessor", () => {
  const prepareAttachments = async (input: Array<{ name?: string }> | undefined) =>
    (input ?? []).map((row) => ({ name: row.name ?? "file", mimeType: "text/plain", size: 5, handling: "text", text: "notes" }));
  return {
    prepareAttachments,
    prepareAttachmentsKeepingFailures: async (input: Array<{ name?: string }> | undefined) => ({
      prepared: await prepareAttachments(input), kept: input ?? [], failed: [],
    }),
  };
});

// These runs were asked for in Spectra, so there is no ChatGPT or Claude step to finish.
vi.mock("@/features/spectra/assistants/actions", () => ({ finishStep: async () => null }));

vi.mock("./harness/attachments", () => ({
  persistRunAttachments: async (runId: string, executionId: string, input: unknown[] | undefined, prepared: unknown[], options: unknown) => {
    calls.push({ name: "persistRunAttachments", args: { runId, executionId, count: prepared.length, options } });
    return { ids: prepared.map((_, index) => `attachment-${index + 1}`), stored: prepared, failed: [] };
  },
  loadRunAttachments: async () => [],
}));

vi.mock("./harness/io", async (importOriginal) => {
  const original = await importOriginal<typeof import("./harness/io")>();
  const handle = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    switch (name) {
      case "spectraHarness:joinableRun":
        return joinable;
      case "spectraArtifacts:getAgentRuntime":
        return agentRuntime;
      case "spectraHarness:queueSteer":
        return { queued: true, threadId: "thread-1" };
      case "spectraHarness:answer":
        return { alreadyAnswered: false };
      case "spectraRuns:get":
        return {
          run: { status: "queued", sourceSurface: "chat", userPrompt: "Make a deck", threadId: "thread-1", executionId: "exec-1" },
          cards: [{ _id: "card-1", runId: "run-1", status: "running", title: "Working", variant: "status", actions: [], updatedAt: 1 }],
          operations: [],
        };
      case "spectraRuns:beginRun":
        return {
          runId: "run-2",
          resultCardId: "card-2",
          card: { _id: "card-2", runId: "run-2", status: "running", title: "Working", variant: "status", actions: [], updatedAt: 1 },
          threadId: "thread-1",
          executionId: "exec-2",
          created: true,
        };
      default:
        return null;
    }
  };
  return { ...original, query: handle, mutate: handle, act: handle };
});

async function post(body: Record<string, unknown>) {
  const { handleSpectraRunRequest } = await import("./runtime");
  const response = await handleSpectraRunRequest(
    new NextRequest("http://localhost/api/spectra/run", { method: "POST", body: JSON.stringify(body) }),
  );
  const text = await response.text();
  const events = text
    .split("\n")
    .filter((line) => line.trim().startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { response, text, events };
}

const named = (name: string) => calls.filter((call) => call.name === name);
const file = { name: "notes.txt", mimeType: "text/plain", handling: "text", data: "bm90ZXM=" };

describe("a message joins the run it belongs to", () => {
  beforeEach(() => {
    calls.length = 0;
    joinable = null;
    agentRuntime = { agentId: "agent-1" };
    process.env.SPECTRA_APP_URL = "http://localhost:3999";
  });
  afterEach(() => {
    delete process.env.SPECTRA_APP_URL;
    vi.unstubAllEnvs();
  });

  it("gives each answer dispatch its own relay channel on the same execution", async () => {
    vi.stubEnv("SPECTRA_COLLAB_TOKEN_SECRET", "launch-relay-fixture-key-".repeat(2));
    const first = await post({ action: "answer", runId: "run-1", executionId: "exec-1", toolCallId: "approve-1", answer: { kind: "approval", allowed: true } });
    const second = await post({ action: "answer", runId: "run-1", executionId: "exec-1", toolCallId: "approve-2", answer: { kind: "approval", allowed: true } });
    const schedules = named("spectraRuns:scheduleExecution");
    const relayIds = schedules.map(call => (call.args.payload as Record<string, unknown>).relayId);
    expect(relayIds).toEqual([expect.any(String), expect.any(String)]);
    expect(relayIds[0]).not.toBe(relayIds[1]);
    for (const [index, result] of [first, second].entries()) {
      const invite = result.events.find(event => event.type === "live_relay");
      expect(invite).toBeDefined();
      const claims = JSON.parse(Buffer.from(String(invite!.ticket).split(".")[0], "base64url").toString());
      expect(claims.sub).toBe(`run-1:exec-1:${relayIds[index]}`);
    }
    // The first here also loads the whole runtime.
  }, 60_000);

  it("joins a working run at its next turn, with its files", async () => {
    joinable = { runId: "run-1", executionId: "exec-1", threadId: "thread-1", status: "running", pending: null };
    const { response, events } = await post({
      action: "run", prompt: "Also add a summary slide", surface: "chat", threadId: "thread-1", attachments: [file],
    });
    expect(response.status).toBe(200);
    expect(events).toEqual([{ type: "steer_queued", runId: "run-1", threadId: "thread-1" }]);
    expect(named("persistRunAttachments")[0]?.args).toMatchObject({ runId: "run-1", executionId: "exec-1", options: { steer: true } });
    expect(named("spectraHarness:queueSteer")[0]?.args).toMatchObject({
      runId: "run-1", executionId: "exec-1", text: "Also add a summary slide", attachmentIds: ["attachment-1"],
    });
    expect(named("spectraThreads:appendMessage")[0]?.args).toMatchObject({ metadata: { steer: true } });
    expect(named("spectraRuns:beginRun")).toHaveLength(0);
  });

  it("takes words written while a program waits for a yes or no as a no and what to do instead", async () => {
    joinable = { runId: "run-1", executionId: "exec-1", threadId: "thread-1", status: "awaiting_resolution", pending: { toolCallId: "ask-1", kind: "question", leave: true } };
    await post({ action: "run", prompt: "Say hello there instead", surface: "chat", threadId: "thread-1" });
    expect(named("spectraHarness:answer")[0]?.args).toMatchObject({ toolCallId: "ask-1", answer: { kind: "question", choiceKey: "deny" }, withWords: true });
    expect(named("spectraHarness:queueSteer")[0]?.args).toMatchObject({ runId: "run-1", text: "Say hello there instead" });
  });

  it("answers a waiting run's question with the message and adds its files to the next turn", async () => {
    joinable = { runId: "run-1", executionId: "exec-1", threadId: "thread-1", status: "awaiting_resolution", pending: { toolCallId: "ask-1", kind: "question" } };
    const { response, events } = await post({
      action: "run", prompt: "Ten slides", surface: "chat", threadId: "thread-1", attachments: [file],
    });
    expect(response.status).toBe(200);
    expect(named("spectraHarness:answer")[0]?.args).toMatchObject({ toolCallId: "ask-1", answer: { kind: "question", text: "Ten slides" } });
    expect(named("spectraHarness:queueSteer")[0]?.args).toMatchObject({ text: "", attachmentIds: ["attachment-1"] });
    expect(named("spectraRuns:scheduleExecution")[0]?.args).toMatchObject({ runId: "run-1", payload: { mode: "resume" } });
    expect(events.map((event) => event.type)).toEqual(["run_created", "thread_ready"]);
    expect(named("spectraRuns:beginRun")).toHaveLength(0);
  });

  it("declines a waiting approval and passes the message on as what to do instead", async () => {
    joinable = { runId: "run-1", executionId: "exec-1", threadId: "thread-1", status: "awaiting_confirmation", pending: { toolCallId: "call-1", kind: "approval" } };
    await post({ action: "run", prompt: "Keep the old title", surface: "chat", threadId: "thread-1" });
    expect(named("spectraHarness:answer")[0]?.args).toMatchObject({ answer: { kind: "approval", allowed: false } });
    expect(named("spectraHarness:queueSteer")[0]?.args).toMatchObject({ text: "Keep the old title" });
  });

  it("joins the run named by steerRunId even without a thread", async () => {
    joinable = { runId: "run-1", executionId: "exec-1", threadId: null, status: "running", pending: null };
    const { events } = await post({ action: "run", prompt: "Shorter", surface: "chat", steerRunId: "run-1" });
    expect(named("spectraHarness:joinableRun")[0]?.args).toMatchObject({ runId: "run-1" });
    expect(events).toEqual([{ type: "steer_queued", runId: "run-1" }]);
  });
});

describe("explicit agent choice", () => {
  beforeEach(() => {
    calls.length = 0;
    joinable = null;
    agentRuntime = { agentId: "agent-1" };
    process.env.SPECTRA_APP_URL = "http://localhost:3999";
  });
  afterEach(() => {
    delete process.env.SPECTRA_APP_URL;
  });

  it("refuses an agent the user can no longer use with a typed error", async () => {
    agentRuntime = null;
    const { response, text } = await post({ action: "run", prompt: "Help", surface: "chat", agentId: "agent-gone" });
    expect(response.status).toBe(409);
    expect(response.headers.get("X-Spectra-Error")).toBe("AI_AGENT_UNAVAILABLE");
    expect(text).toContain("switch back to Auto");
    expect(named("spectraRuns:beginRun")).toHaveLength(0);
  });

  it("starts with the chosen agent, explicitly", async () => {
    const { events } = await post({ action: "run", prompt: "Help", surface: "chat", agentId: "agent-1" });
    expect(named("spectraRuns:scheduleExecution")[0]?.args).toMatchObject({ payload: { mode: "start", agentId: "agent-1" } });
    expect(named("spectraRuns:get")).toHaveLength(0);
    expect(events.map((event) => event.type)).toEqual(["run_created", "thread_ready"]);
  });

  describe("for a project on a computer", () => {
    const word = "a-word-only-this-page-knows-and-nobody-reads";
    beforeEach(() => void computer.ask.mockReset());

    it("asks that computer first, and passes on only the word's fingerprint", async () => {
      computer.ask.mockResolvedValue({});
      await post({ action: "run", prompt: "Make it faster", surface: "chat", threadId: "thread-1", goAhead: { word, computer: "pc-1" } });
      const goAhead = await fingerprint(word);
      expect(computer.ask).toHaveBeenCalledWith({ accountId: "account_1", goAhead }, { do: "may-work" }, expect.any(Number), "pc-1");
      expect(named("spectraRuns:beginRun")[0]?.args).toMatchObject({ goAhead, letIn: "pc-1" });
      expect(JSON.stringify(calls)).not.toContain(word);
    });

    it.each(["run", "steer", "retry"])("writes nothing down when the computer doesn't know the device (%s)", async (action) => {
      computer.ask.mockRejectedValue(new Error("NOT_LET_IN: This device isn’t let in on the computer yet."));
      const { response, text } = await post({ action, prompt: "Hi", text: "Hi", surface: "chat", threadId: "thread-1", runId: "run-1", executionId: "exec-1", goAhead: { word, computer: "pc-1" } });
      expect([response.status, response.headers.get("X-Spectra-Error"), text]).toEqual([403, "NOT_LET_IN", "This device isn’t let in on the computer yet."]);
      for (const name of ["spectraRuns:beginRun", "spectraHarness:queueSteer", "spectraRuns:resetForRetry", "spectraThreads:appendMessage"]) expect(named(name)).toEqual([]);
    });

    it("never takes the server's word for a computer that wasn't asked", async () => {
      await post({ action: "run", prompt: "Hi", surface: "chat", threadId: "thread-1", goAhead: { word }, letIn: "pc-1" });
      expect(computer.ask).not.toHaveBeenCalled();
      expect(named("spectraRuns:beginRun")[0]?.args).not.toHaveProperty("letIn");
    });
  });

  it("switches the thread back to Auto when agentId is null", async () => {
    await post({ action: "run", prompt: "Help", surface: "chat", threadId: "thread-1", agentId: null });
    expect(named("spectraRuns:beginRun")[0]?.args).toMatchObject({ clearRetainedAgent: true });
    expect(named("spectraArtifacts:getAgentRuntime")).toHaveLength(0);
    const payload = named("spectraRuns:scheduleExecution")[0]?.args.payload as Record<string, unknown>;
    expect(payload.agentId).toBeUndefined();
  });

  it("keeps what the user pointed at as labels for the run", async () => {
    await post({
      action: "run", prompt: "Fix this", surface: "chat",
      open: [{ id: "doc-1", type: "document", title: "Essay" }],
      selection: { text: "second paragraph", in: { id: "doc-1", type: "document", title: "Essay" } },
      references: [{ id: "deck-1", type: "presentation", title: "Deck" }],
    });
    expect(named("spectraRuns:beginRun")[0]?.args.pointers).toMatchObject({
      open: [{ id: "doc-1", type: "document", title: "Essay" }],
      selection: { text: "second paragraph" },
      references: [{ id: "deck-1" }],
    });
  });
});
