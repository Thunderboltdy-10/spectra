import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ query: vi.fn(), mutate: vi.fn(), apply: vi.fn(), device: vi.fn(), restore: vi.fn(), computer: vi.fn() }));
vi.mock("@/features/spectra/code/github-server", () => ({ askComputer: io.computer }));
vi.mock("./io", () => ({ query: io.query, mutate: io.mutate }));
vi.mock("@/features/spectra/ai/yjs-artifact-operation", () => ({ applyAiArtifactMutation: io.apply }));
vi.mock("@/lib/device-restore-server", () => ({ deviceUndoPlan: io.device, restoreDeviceVersion: io.restore }));
import { revertRun } from "./revert-run";

const before = { title: "Quiz", content: { questions: [{ id: "q3", prompt: "Original", answer: 4 }] }, tags: ["waves"] };
let planned: (plan: { restored: Array<{ artifactId: string; snapshot: object }>; blocked: object[] }) => void;
let state: object;
beforeEach(() => {
  vi.resetAllMocks();
  let plan = { restored: [{ artifactId: "quiz", snapshot: before as object }], blocked: [] as object[] };
  planned = (next) => { plan = next; };
  state = { run: { status: "completed", executionId: "exec-1" }, cards: [{ _id: "card-1", actions: [{ key: "open", targetId: "quiz" }, { key: "revert" }] }], operations: [] };
  io.query.mockImplementation(async (name: string) => name === "changeGroups:revertPlanForRun" ? plan : state);
  io.device.mockResolvedValue({ restore: [], keep: [], notes: [] });
  io.mutate.mockImplementation(async (name: string) => {
    if (name === "spectraRunUndo:reverseWrites") return { counts: {}, left: [], kept: [], trashedWorks: [] };
  });
});

describe("the shared run reversal", () => {
  it("restores the saved snapshot exactly and updates the existing result card", async () => {
    const response = await revertRun("actor", "run-1", "exec-1");
    expect(response.status).toBe(200);
    const request = io.apply.mock.calls[0]![0];
    expect(request.resolveDesired({ title: "Changed", content: { questions: [] }, summary: "Current", tags: [] })).toEqual({ ...before, summary: "Current" });
    expect(request).toMatchObject({ artifactId: "quiz", runId: "run-1", executionId: "exec-1", operationId: "restore:run-1:quiz", claimActorKind: "human" });
    expect(io.mutate).toHaveBeenCalledWith("spectraRuns:patchResultCard", expect.objectContaining({ actions: [{ key: "open", targetId: "quiz" }, { key: "undone", label: "Undone" }] }));
  });

  it("doesn't say it put something back when there is no copy of it", async () => {
    planned({ restored: [{ artifactId: "quiz", snapshot: { title: "Quiz", tags: [], spectraSnapshotOmitted: true } }], blocked: [] });
    const response = await revertRun("actor", "run-1", "exec-1");
    expect(response.status).toBe(409);
    expect(io.apply).not.toHaveBeenCalled();
  });

  it("preserves a later human edit instead of approximating an inverse", async () => {
    planned({ restored: [], blocked: [{ artifactId: "quiz", reason: "Edited later" }] });
    const response = await revertRun("actor", "run-1", "exec-1");
    expect(response.status).toBe(409);
    expect(io.apply).not.toHaveBeenCalled();
  });

  it("does not restore content into a newly created artifact that reversal trashed", async () => {
    io.mutate.mockImplementation(async () => ({ counts: { works: 1 }, left: [], kept: [], trashedWorks: ["quiz"] }));
    expect((await revertRun("actor", "run-1", "exec-1")).status).toBe(200);
    expect(io.apply).not.toHaveBeenCalled();
  });

  it("uses the existing device version fence and keeps unavailable device artifact", async () => {
    io.device.mockResolvedValue({ restore: [{ artifactId: "device-work", versionId: 42 }], keep: ["offline-work"], notes: [] });
    await revertRun("actor", "run-1", "exec-1");
    expect(io.mutate).toHaveBeenCalledWith("spectraRunUndo:reverseWrites", { runId: "run-1", executionId: "exec-1", keepWorks: ["offline-work"] });
    expect(io.restore).toHaveBeenCalledWith({ artifactId: "device-work", versionId: "device:42", requestId: "undo:run-1:device-work" });
  });

  it("discovers affected native artifacts beyond the result card's display limit", async () => {
    const affected = Array.from({ length: 30 }, (_,i) => ({ type: "artifact", id: `work-${i}` }));
    state = { run: { status: "completed", executionId: "exec-1" }, cards: [], operations: [{ type: "artifact.update", status: "executed", affected }] };
    await revertRun("actor", "run-1", "exec-1");
    expect(io.device.mock.calls[0]![0]).toEqual(expect.arrayContaining(affected.map(item => item.id)));
  });

  describe("a reply that changed a project's files", () => {
    beforeEach(() => {
      planned({ restored: [], blocked: [] });
      state = { run: { status: "completed", executionId: "exec-1" }, cards: [{ _id: "card-1", actions: [{ key: "revert", targetType: "thread", targetId: "thread-1" }] }], operations: [] };
      const others = io.query.getMockImplementation()!;
      io.query.mockImplementation(async (name: string) => (name === "identity:me" ? { accountId: "account" } : name === "agentSessions:computerOf" ? "laptop" : others(name)));
    });

    it("puts them back and names the ones the person changed since", async () => {
      io.computer.mockResolvedValue({ back: ["game.js", "new.css"], left: ["index.html"], known: true });
      const said = await (await revertRun("actor", "run-1", "exec-1")).json();
      expect(io.computer).toHaveBeenCalledWith({ accountId: "account" }, { do: "undo", threadId: "thread-1", messageId: "run-1" }, expect.any(Number), "laptop", true);
      expect(said).toMatchObject({ changed: true, summary: "Undone: put 2 files back.", notes: ["Changed since, so left as it is: index.html."] });
    });

    it("says so when that computer has nothing from before it", async () => {
      io.computer.mockResolvedValue({ back: [], left: [], known: false });
      planned({ restored: [{ artifactId: "quiz", snapshot: before }], blocked: [] });
      expect((await (await revertRun("actor", "run-1", "exec-1")).json()).notes).toEqual([expect.stringContaining("files stay as they are")]);
    });

    it("says whose undo it is, for a computer that takes one only from a device it let in", async () => {
      io.computer.mockResolvedValue({ back: ["game.js"], left: [], known: true });
      await revertRun("actor", "run-1", "exec-1", undefined, undefined, "word");
      expect(io.computer.mock.calls[0]?.[0]).toEqual({ accountId: "account", goAhead: "word" });
    });

    it("undoes nothing while their computer is away", async () => {
      io.computer.mockRejectedValue(new Error("CODE_COMPUTER_UNAVAILABLE: Spectra for desktop isn’t answering on the computer this project is on."));
      const response = await revertRun("actor", "run-1", "exec-1");
      expect([response.status, await response.text()]).toEqual([409, "Spectra for desktop isn’t answering on the computer this project is on."]);
      expect(io.mutate).not.toHaveBeenCalled();
    });

    it("asks first when the undo comes from Spectra", async () => {
      const authorize = vi.fn(async () => new Response("no", { status: 403 }));
      await revertRun("actor", "run-1", "exec-1", authorize);
      expect(authorize).toHaveBeenCalledWith(expect.anything(), [], true);
      expect(io.computer).not.toHaveBeenCalled();
    });
  });

  it("rejects a stale attempt before any reversal writes", async () => {
    expect((await revertRun("actor", "run-1", "old-attempt")).status).toBe(409);
    expect(io.mutate).not.toHaveBeenCalled();
    expect(io.apply).not.toHaveBeenCalled();
  });

  it("does not replay an already completed Undo over later work", async () => {
    io.query.mockResolvedValue({ run: { status: "completed", executionId: "exec-1" }, cards: [{ actions: [{ key: "undone" }] }] });
    expect((await revertRun("actor", "run-1", "exec-1")).status).toBe(409);
    expect(io.mutate).not.toHaveBeenCalled();
    expect(io.apply).not.toHaveBeenCalled();
  });

  it("recovers the same requesting run's receipt without repeating reversal writes", async () => {
    io.query.mockResolvedValue({ run: { status: "completed", executionId: "exec-1" }, cards: [{ summary: "Undone: restored 1 artifact.", actions: [{ key: "undone" }], provenance: { undoneByRunId: "requester" } }] });
    const response = await revertRun("actor", "run-1", "exec-1", undefined, "requester");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ changed: true, summary: "Undone: restored 1 artifact." });
    expect((await revertRun("actor", "run-1", "exec-1", undefined, "another-requester")).status).toBe(409);
    expect(io.mutate).not.toHaveBeenCalled();
    expect(io.apply).not.toHaveBeenCalled();
  });
});
