import { describe, expect, it } from "vitest";
import { arrangeMenu, type StudioMenuItem } from "../components/studio-context-menu";

const item = (key: string, extra: Partial<StudioMenuItem> = {}): StudioMenuItem => ({ key, label: key, onSelect: () => undefined, ...extra });

describe("arrangeMenu", () => {
  it("puts proofing first, Cut Copy Paste next, and merges submenus of one key", () => {
    const groups = arrangeMenu([
      [item("insert", { items: [item("table")] })],
      [item("cut", { kind: "tool" }), item("copy", { kind: "tool" })],
      [item("proof-message", { kind: "note" })],
      [item("ask"), item("insert", { items: [item("reference")] })],
    ]);
    expect(groups.map((group) => group.map((entry) => entry.key))).toEqual([["proof-message"], ["cut", "copy"], ["insert"], ["ask"]]);
    expect(groups[2]![0]!.items!.map((entry) => entry.key)).toEqual(["table", "reference"]);
  });

  it("drops empty groups and empty submenus", () => {
    expect(arrangeMenu([[], [item("more", { items: [] })], [item("ask")]])).toEqual([[expect.objectContaining({ key: "ask" })]]);
  });
});
