import { expect, it } from "vitest";
import { movingFrom } from "../organization/moving-files";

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
