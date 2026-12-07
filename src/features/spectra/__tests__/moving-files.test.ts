import { describe, expect, it } from "vitest";
import { movingFrom, importLabels, stoppedLabels } from "../organization/moving-files";

const item = (path: string, direction: "toSpectra" | "fromSpectra" = "toSpectra") =>
  ({ id: path, grantId: "g", path, direction, phase: "running" }) as never;

it("shows files with no row yet under their folders, and marks the ones here", () => {
  const moving = movingFrom(
    [item("a/New.docx"), item("a/Old.docx"), item("Out.xlsx", "fromSpectra"), item("gone.docx")],
    [{ nodeId: null, placeIds: ["root", "a"] }, { nodeId: "old", placeIds: [] }, { nodeId: "out", placeIds: [] }, null],
    5,
  );
  expect(moving.arriving).toEqual([{ key: "g:a/New.docx", name: "New.docx", placeIds: ["root", "a"] }]);
  expect(Object.fromEntries(moving.labels)).toEqual({
    root: "Bringing files in", a: "Bringing files in", old: "Updating from the file", out: "Saving to this computer",
  });
  expect(moving.waiting).toBe(5);
});

describe("folders still filling after the Add sheet closed", () => {
  it("say so on their row with how many came in, until they are done", () => {
    const labels = importLabels(
      [
        { folderNodeId: "copy", added: 12, backoff: { stopped: false } },
        { folderNodeId: "stopped", added: 3, backoff: { stopped: true } },
        { folderNodeId: null, added: 1, backoff: { stopped: false } },
      ],
      [
        { walking: true, rootNodeId: "ibdp", fileCount: 1_340 },
        { walking: true, rootNodeId: "fresh", fileCount: 0 },
        { walking: false, rootNodeId: "notion", fileCount: 9 },
      ],
    );
    expect(Object.fromEntries(labels)).toEqual({
      copy: "Adding files, 12 so far",
      ibdp: "Adding files, 1,340 so far",
      fresh: "Adding files",
    });
  });
});

it("marks a folder whose adding stopped, from the server or this browser", () => {
  const labels = stoppedLabels(
    [{ folderNodeId: "copy", backoff: { stopped: true } }, { folderNodeId: "going", backoff: { stopped: false } }],
    [{ rootNodeId: "synced" }],
  );
  expect([...labels.keys()].sort()).toEqual(["copy", "synced"]);
  expect(labels.get("synced")).toMatch(/Adding stopped/);
});
