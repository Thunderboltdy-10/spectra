// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ artifact: vi.fn(), thread: vi.fn() }));
vi.mock("../../data/api", async (original) => ({
  ...(await original<typeof import("../../data/api")>()),
  getSpectraArtifact: reads.artifact,
  getSpectraThread: reads.thread,
}));
import { nameTabs } from "../main-tab-row";
import { usePanes } from "../pane-store";
import type { PaneTab } from "../pane-model";

const tab = (kind: "artifact" | "thread", ref: string) => ({ id: `${kind}:${ref}`, kind, ref, title: "" }) as PaneTab;
const retitle = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  usePanes.setState({ retitle });
});

it("names every filed tab with one question and reads no work", async () => {
  const query = vi.fn(async () => ({
    identities: [
      { kind: "work", sourceId: "w1", name: "Cells", blueprintKey: "slides", nativeFormat: "pptx" },
      { kind: "thread", sourceId: "t1", name: "Enzymes" },
    ],
  }));
  await nameTabs({ query } as never, [tab("artifact", "w1"), tab("thread", "t1")]);
  expect(query).toHaveBeenCalledTimes(1);
  expect(reads.artifact).not.toHaveBeenCalled();
  expect(retitle).toHaveBeenCalledWith("artifact", "w1", "Cells", expect.any(String));
  expect(retitle).toHaveBeenCalledWith("thread", "t1", "Enzymes");
});

it("reads a work itself when it isn't in the person's Library, or the question failed", async () => {
  reads.artifact.mockResolvedValue({ artifact: { _id: "w2", title: "Shared plan", blueprintKey: "document" } });
  await nameTabs({ query: async () => ({ identities: [] }) } as never, [tab("artifact", "w2")]);
  await nameTabs({ query: async () => { throw new Error("offline"); } } as never, [tab("artifact", "w2")]);
  await vi.waitFor(() => expect(retitle).toHaveBeenCalledTimes(2));
  expect(retitle).toHaveBeenCalledWith("artifact", "w2", "Shared plan", expect.any(String));
});
