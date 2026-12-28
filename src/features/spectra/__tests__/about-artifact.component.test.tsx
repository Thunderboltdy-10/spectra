// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpectraArtifact } from "../data/api";

const mocks = vi.hoisted(() => ({ threads: vi.fn(), placement: vi.fn(), moveTo: vi.fn() }));

vi.mock("../data/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/api")>()),
  getSpectraThreadsAboutWork: mocks.threads,
}));

vi.mock("../components/work-origin", () => ({
  forgetWorkPlaces: () => undefined,
  useWorkPlaces: () => [],
  WorkPlaceLink: () => null,
}));

vi.mock("convex/react", async (importOriginal) => ({ ...(await importOriginal<typeof import("convex/react")>()), useConvex: () => ({ query: mocks.placement }) }));
vi.mock("../data/use-authed-args", () => ({ useAuthedArgs: (args: unknown) => args }));
vi.mock("../data/use-calm-query", () => ({ useCalmQuery: () => undefined }));
vi.mock("../organization/workspace-transfer", () => ({ useWorkspaceTransfer: () => ({ moveTo: mocks.moveTo }) }));
vi.mock("../organization/move-to-picker", () => ({
  MoveToPicker: ({ nodes, onPick }: { nodes: { name: string }[]; onPick: (to: { nodeId: string; name: string }) => void }) => (
    <button type="button" onClick={() => onPick({ nodeId: "bio", name: "Biology" })}>{`${nodes[0]!.name} to Biology`}</button>
  ),
}));
vi.mock("../proposals/suggestions", () => ({ useSuggestionsFor: () => [] }));
vi.mock("../proposals/suggestion-card", () => ({ SuggestionLine: () => null }));

vi.mock("../organization/source-origin", () => ({ WorkOrigin: () => null }));

import { AboutArtifact, ArtifactThreads } from "../components/about-artifact";

const work = {
  _id: "work-1",
  title: "Photosynthesis notes",
  blueprintKey: "document",
  summary: "How plants make sugar.",
  createdAt: Date.now() - 86_400_000,
  updatedAt: Date.now() - 60_000,
  accessLevel: "edit",
  isShared: false,
} as unknown as SpectraArtifact;

beforeEach(() => {
  mocks.threads.mockResolvedValue({
    threads: [
      { _id: "t1", title: "Explain the light reactions", artifactId: "work-1", updatedAt: Date.now(), status: "active", origin: "artifact", createdAt: Date.now() },
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("what the pane says about an artifact", () => {
  it("says who has it, with Share beside it", () => {
    const onShare = vi.fn();
    render(<AboutArtifact work={work} onShare={onShare} />);
    expect(screen.getByRole("group", { name: "Who has it" }).textContent).toContain("Only you");
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(onShare).toHaveBeenCalled();
  });

  it("moves it from where it says it is kept", async () => {
    mocks.placement.mockResolvedValue({ node: { nodeId: "n1", name: "Photosynthesis notes" }, ancestors: [] });
    mocks.moveTo.mockResolvedValue(undefined);
    render(<AboutArtifact work={work} />);
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    fireEvent.click(await screen.findByText("Photosynthesis notes to Biology"));
    expect(mocks.moveTo).toHaveBeenCalledWith([{ nodeId: "n1", name: "Photosynthesis notes" }], { nodeId: "bio", name: "Biology" });
  });

  it("offers no move and no share of what someone else shared", () => {
    render(<AboutArtifact work={{ ...work, ownership: "shared", accessLevel: "read", owner: { name: "Ana" } } as unknown as SpectraArtifact} />);
    expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
    expect(screen.getByRole("group", { name: "Kept in" }).textContent).toBe("Shared with you by Ana");
    expect(screen.getByRole("group", { name: "Who has it" }).textContent).toBe("You can read it");
  });

  it("lists only this artifact's threads, and opens one", async () => {
    const onOpenThread = vi.fn();
    render(<ArtifactThreads work={work} onOpenThread={onOpenThread} />);
    // The server answers for this work alone.
    expect(mocks.threads).toHaveBeenCalledWith("work-1");
    fireEvent.click(await screen.findByText("Explain the light reactions"));
    expect(onOpenThread).toHaveBeenCalledWith({ id: "t1", title: "Explain the light reactions" });
    expect(screen.queryByText("Something else")).toBeNull();
  });

  it("offers another try when the threads fail to load", async () => {
    mocks.threads.mockRejectedValueOnce(new Error("offline"));
    render(<ArtifactThreads work={work} onOpenThread={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Explain the light reactions")).toBeTruthy();
  });
});
