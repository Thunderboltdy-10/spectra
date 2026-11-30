// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Sync settings (02-sync.md): the five questions for one synced folder, a
 * choice saved the moment it's pressed; and the first-time question asked in
 * the Library, gone once answered.
 */

const mocks = vi.hoisted(() => ({
  results: {} as Record<string, unknown>,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  bridge: null as null | { mounts: { id: string; paused?: boolean; notIncluded: { path: string; reason: string }[] }[] },
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: never) => mocks.results[getFunctionName(ref)],
  useMutation: (ref: never) => async (args: Record<string, unknown>) => {
    mocks.calls.push({ name: getFunctionName(ref), args });
    return { changed: true, settled: 1 };
  },
}));
vi.mock("../bridge/client", () => ({ loadBridgeStatusCache: () => mocks.bridge }));
vi.mock("../devices/device-actions", () => ({ runLocalDeviceAction: vi.fn() }));
vi.mock("../connectors/cloud-links", () => ({ importNotionTree: vi.fn(async () => ({ added: 2, skipped: 0, folderNodeId: null, more: false })) }));

import { SyncQuestions, SyncSettingsDialog, groupSkipped } from "../sync/sync-settings";

const computer = {
  kind: "computer",
  mountId: "mount1",
  grantId: "grant1",
  deviceId: "device1",
  connectionId: null,
  rootExternalId: null,
  name: "School",
  where: "Ana's laptop",
  files: 12,
  settings: { when: "automatically", newFiles: "add", onDelete: null, kept: "computer-and-spectra", moves: "only-in-spectra" },
  fixed: {},
  legacy: false,
  skippedKinds: ["video", "audio"],
};

beforeEach(() => {
  mocks.results = {};
  mocks.calls = [];
  mocks.bridge = null;
});
afterEach(cleanup);

describe("Sync settings", () => {
  it("shows the folder, where it syncs and each answer, and saves a choice at once", async () => {
    mocks.results["syncSettings:forNode"] = computer;
    render(<SyncSettingsDialog nodeId="node1" onClose={() => {}} />);
    expect(screen.getByText("School")).toBeTruthy();
    expect(screen.getByText(/Synced with Ana's laptop · 12 files/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Automatically/ }).getAttribute("aria-checked")).toBe("true");
    // Unanswered deletes say Spectra asks.
    expect(screen.getByText("Spectra asks the first time you delete something here.")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /Only when I press Sync now/ }));
    expect(screen.getByRole("radio", { name: /Only when I press Sync now/ }).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(mocks.calls[0]).toMatchObject({ name: "syncSettings:change", args: { nodeId: "node1", setting: { key: "when", value: "only-sync-now" } } }));
    await waitFor(() => expect(screen.getByLabelText("Saved")).toBeTruthy());
    // Not this computer: the folder's controls live on the one that holds it.
    expect(screen.getByText(/work from Spectra on Ana's laptop/)).toBeTruthy();
  });

  it("offers the new sync to an old folder", async () => {
    mocks.results["syncSettings:forNode"] = { ...computer, legacy: true };
    render(<SyncSettingsDialog nodeId="node1" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(screen.getByText("Folders and deletes sync now")).toBeTruthy());
    expect(mocks.calls[0]?.name).toBe("syncSettings:turnOnNewSync");
  });

  it("shows what Notion decides as one answer with why, and checks for new pages", async () => {
    mocks.results["syncSettings:forNode"] = {
      ...computer,
      kind: "notion",
      grantId: null,
      connectionId: "conn1",
      rootExternalId: "page1",
      where: "Ana's Notion",
      settings: { ...computer.settings, onDelete: "spectra-only" },
      fixed: { when: "Notion changes come in as they happen.", onDelete: "Deleting here leaves the page in Notion.", moves: "Reorganise freely." },
    };
    render(<SyncSettingsDialog nodeId="node1" onClose={() => {}} />);
    expect(screen.getByText("New pages in this folder")).toBeTruthy();
    expect(screen.getByText("Deleting here leaves the page in Notion.")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Delete it in both places/ })).toBeNull();
    expect(screen.queryByText("Where it's kept")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Check for new pages/ }));
    await waitFor(() => expect(screen.getByText("2 new pages")).toBeTruthy());
  });
});

describe("what a folder leaves out", () => {
  it("offers PDFs and images to an older folder, once", async () => {
    mocks.results["syncSettings:forNode"] = { ...computer, skippedKinds: ["pdf", "image", "video"] };
    render(<SyncSettingsDialog nodeId="node1" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Add them" }));
    await waitFor(() => expect(screen.getByText("PDFs and images are coming in")).toBeTruthy());
    expect(mocks.calls[0]).toMatchObject({ name: "syncSettings:bringKindsIn", args: { nodeId: "node1", kinds: ["pdf", "image"] } });
  });

  it("lists skipped files by reason, with Add them anyway for a kind but not for size", async () => {
    mocks.bridge = {
      mounts: [{ id: "grant1", notIncluded: [
        { path: "Trips/Lake.mp4", reason: "excluded" },
        { path: "Trips/Hike.mov", reason: "excluded" },
        { path: "Backup.iso", reason: "too-large" },
      ] }],
    };
    mocks.results["syncSettings:forNode"] = computer;
    render(<SyncSettingsDialog nodeId="node1" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Skipped files/ }));
    expect(screen.getByText("Videos aren't synced")).toBeTruthy();
    expect(screen.getByText("Lake.mp4")).toBeTruthy();
    expect(screen.getByText("Over 100 MB")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add them anyway/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Add them anyway/ }));
    await waitFor(() => expect(screen.getByText("Coming in")).toBeTruthy());
    expect(mocks.calls[0]).toMatchObject({ name: "syncSettings:bringKindsIn", args: { kinds: ["video"] } });
  });

  it("groups by kind and reason, biggest first", () => {
    const groups = groupSkipped([
      { path: "a.png", reason: "excluded" },
      { path: "b.zip", reason: "excluded" },
      { path: "c.png", reason: "excluded" },
      { path: "d.docx", reason: "ignored" },
    ]);
    expect(groups.map((group) => [group.key, group.items.length])).toEqual([["kind:image", 2], ["kind:archive", 1], ["ignored", 1]]);
  });
});

describe("a first-time question", () => {
  it("asks once, in words about the file and the computer, and leaves when answered", async () => {
    mocks.results["syncSettings:questions"] = [
      { mountId: "mount1", nodeId: "node1", operation: "delete", folder: "School", where: "Ana's laptop", count: 1, first: "Essay.docx", at: 1 },
    ];
    render(<SyncQuestions />);
    expect(screen.getByText("Delete “Essay.docx” on Ana's laptop too?")).toBeTruthy();
    expect(screen.getByText("Spectra remembers this for School.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Only remove from Spectra" }));
    expect(screen.queryByText("Delete “Essay.docx” on Ana's laptop too?")).toBeNull();
    await waitFor(() => expect(mocks.calls[0]).toMatchObject({ name: "syncSettings:answerQuestion", args: { mountId: "mount1", question: { operation: "delete", answer: "spectra-only" } } }));
  });
});
