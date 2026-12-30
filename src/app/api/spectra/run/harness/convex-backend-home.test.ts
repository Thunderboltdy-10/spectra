import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoopDeps } from "@/features/spectra/ai/harness/loop";

/*
 * Someone keeps their work on their computer and asks for something new while
 * it is asleep. Nothing goes online by itself, and nothing written is lost:
 * they are asked, and a yes saves the same finished work.
 */

const io = vi.hoisted(() => ({ query: vi.fn(), mutate: vi.fn(), store: vi.fn(), write: vi.fn() }));
vi.mock("./io", async (original) => ({ ...(await original<typeof import("./io")>()), query: io.query, mutate: io.mutate, act: vi.fn(async () => ({ approvalReasons: [] })) }));
vi.mock("@/lib/device-store", async (original) => ({ ...(await original<typeof import("@/lib/device-store")>()), reachableDeviceStore: io.store }));
vi.mock("@/features/spectra/ai/yjs-artifact-operation", async () => ({ readLiveArtifactValue: vi.fn(), applyAiArtifactMutation: io.write }));

const { ConvexHarnessBackend } = await import("./convex-backend");
const { runHarnessLoop, emptyLoopState } = await import("@/features/spectra/ai/harness/loop");
const { createArtifactTool } = await import("@/features/spectra/ai/harness/tools/artifacts");
const { createSession } = await import("@/features/spectra/ai/harness/tools/shared");

let settings: { accountId: string; storage: string | null; hasDevice: boolean };
beforeEach(() => {
  vi.resetAllMocks();
  settings = { accountId: "acc", storage: null, hasDevice: true };
  io.query.mockImplementation(async (name: string) => (name === "deviceWorks:settings" ? settings : null));
  io.mutate.mockImplementation(async (name: string) => {
    if (name === "spectraOperations:recordPlan") return { operationIds: ["op-1"] };
    if (/createPending|finalizePendingLive|finishCreate/.test(name)) return { artifactId: "made-1" };
    return {};
  });
  io.write.mockResolvedValue({ changedRegionIds: [] });
});

const report = { type: "document", title: "Titration report", content: { markdown: "# Titration report\n\nThe mean titre is 21.40 cm³." } };
const harness = (decide: LoopDeps["decide"] = ({ effect }) => (effect === "read" || effect === "write" ? "allow" : "ask")) => {
  const backend = new ConvexHarnessBackend({ actorClerkId: "actor", runId: "run", executionId: "exec", timeZone: "UTC", prompt: "Write my report" });
  let turn = 0;
  const deps: LoopDeps = {
    systemPrompt: "", runId: "run", signal: new AbortController().signal, decide,
    tools: [createArtifactTool(createSession({ backend, prompt: "Write my report" }))] as LoopDeps["tools"],
    callModel: async () => (turn++ ? { text: "Done.", toolCalls: [] } : { text: "", toolCalls: [{ id: "c1", name: "create_artifact", arguments: JSON.stringify(report) }] }),
  };
  return deps;
};
const created = () => io.mutate.mock.calls.filter(([name]) => name === "spectraArtifacts:createPending").map(([, args]) => args as Record<string, unknown>);
const result = (state: { messages: Array<{ role: string; content?: unknown }> }) => String(state.messages.findLast((message) => message.role === "tool")?.content);

describe("new work while the computer can't be reached", () => {
  it("asks first, and a yes keeps the same work online", async () => {
    io.store.mockResolvedValue(null);
    const deps = harness();
    const asked = await runHarnessLoop(emptyLoopState([{ role: "user", content: "Write my report" }]), deps);
    expect(asked).toMatchObject({ status: "paused", pending: { kind: "approval", toolName: "create_artifact",
      question: "Your artifacts are kept on your computer, and Spectra for desktop isn't open there. Keep *Titration report* online instead?" } });
    expect(io.mutate).not.toHaveBeenCalled();

    const done = await runHarnessLoop(asked.state, deps, { kind: "approval", allowed: true });
    expect(done.status).toBe("completed");
    expect(created()).toHaveLength(1);
    expect(created()[0]).not.toHaveProperty("storageStoreId");
    expect(result(done.state)).toContain("Created the document *Titration report*");
  });

  it("goes to the computer after all when it answers before the yes", async () => {
    io.store.mockResolvedValueOnce(null).mockResolvedValue("store-1");
    const deps = harness();
    const asked = await runHarnessLoop(emptyLoopState([{ role: "user", content: "Write my report" }]), deps);
    await runHarnessLoop(asked.state, deps, { kind: "approval", allowed: true });
    expect(created()).toEqual([expect.objectContaining({ storageStoreId: "store-1" })]);
  });

  it("makes nothing after a no", async () => {
    io.store.mockResolvedValue(null);
    const deps = harness();
    const asked = await runHarnessLoop(emptyLoopState([{ role: "user", content: "Write my report" }]), deps);
    const done = await runHarnessLoop(asked.state, deps, { kind: "approval", allowed: false });
    expect(created()).toEqual([]);
    expect(result(done.state)).toContain("did not allow this");
  });

  it("doesn't take a yes to making it for a yes to putting it online", async () => {
    io.store.mockResolvedValue(null);
    const deps = harness(({ effect }) => (effect === "read" ? "allow" : "ask"));
    const asked = await runHarnessLoop(emptyLoopState([{ role: "user", content: "Write my report" }]), deps);
    expect(asked).toMatchObject({ status: "paused" });
    const done = await runHarnessLoop(asked.state, deps, { kind: "approval", allowed: true });
    expect(created()).toEqual([]);
    expect(result(done.state)).toContain("Spectra for desktop isn't open there");
  });

  it("never asks someone who keeps their work online", async () => {
    settings.storage = "cloud";
    const done = await runHarnessLoop(emptyLoopState([{ role: "user", content: "Write my report" }]), harness());
    expect(done.status).toBe("completed");
    expect(io.store).not.toHaveBeenCalled();
    expect(created()).toHaveLength(1);
  });
});
