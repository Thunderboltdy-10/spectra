import { describe, expect, it } from "vitest";
import { entriesOf, placeSections, topSections, workSections } from "../organization/list-sections";
import type { TreeNode } from "../organization/tree-client";
import type { WorkUnitRead } from "../work-units/work-unit-model";

const now = new Date(2026, 11, 22, 12).getTime();
const node = (nodeId: string, kind: TreeNode["kind"] = "work") => ({ nodeId, kind, name: nodeId, sourceId: `s-${nodeId}`, isContainer: kind !== "work", activityAt: now }) as unknown as TreeNode;
const unit = (id: string, artifactId = "x") => ({ workUnitId: id, title: id, links: [{ artifactId }] }) as unknown as WorkUnitRead;

describe("the Library's sections in the list", () => {
  it("lists works, workspaces, folders, loose things, then the rest by day, each once", () => {
    const loose = node("loose");
    const sections = topSections({ top: [node("ws", "workspace"), node("folder", "folder"), loose], workspaces: [node("ws", "workspace")], recent: [loose, node("essay")], units: [unit("u")], tasks: [], now });
    expect(sections.map((section) => [section.label, section.rows.map((row) => row.key)])).toEqual([
      ["In progress", ["unit:u"]],
      ["Workspaces", ["ws"]],
      ["Folders", ["folder"]],
      ["Loose items", ["loose"]],
      ["Today", ["essay"]],
    ]);
  });

  it("shows inside a place only the works that use something kept there", () => {
    const sections = placeSections({ folders: [node("f", "folder")], contents: [node("a")], units: [unit("here", "s-a"), unit("elsewhere")], now });
    expect(sections[0]!.rows.map((row) => row.key)).toEqual(["unit:here"]);
  });

  it("keeps a folded section's heading and count, without its rows", () => {
    const entries = entriesOf(workSections([unit("a")], [unit("b"), unit("c")]), new Set(["works:completed"]));
    expect(entries.map((entry) => (entry.kind === "heading" ? [entry.label, entry.count, entry.folded] : entry.key))).toEqual([["In progress", 1, false], "unit:a", ["Completed", 2, true]]);
  });
});
