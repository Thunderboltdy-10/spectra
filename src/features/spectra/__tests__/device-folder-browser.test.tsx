// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "../organization/tree-client";

const tree = vi.hoisted(() => ({ children: vi.fn(), placed: [] as unknown[] }));
vi.mock("../organization/tree-client", async (original) => ({
  ...(await original<typeof import("../organization/tree-client")>()),
  useTreeChildren: tree.children,
}));
vi.mock("../devices/place-in-menu", () => ({
  PlaceInMenu: ({ items, skip, children }: { items: unknown[]; skip: Set<string>; children: ReactNode }) => {
    tree.placed = [items, [...skip]];
    return <>{children}</>;
  },
}));
import { DeviceFolderBrowser } from "../devices/device-folder-browser";

const node = (nodeId: string, kind: TreeNode["kind"], name: string, extra: Partial<TreeNode> = {}) =>
  ({ nodeId, parentId: "root", kind, name, orderKey: nodeId, pinned: false, isContainer: kind !== "work", createdAt: 1, updatedAt: 1, activityAt: 1, ...extra }) as TreeNode;

const rows: Record<string, TreeNode[]> = {
  root: [node("w1", "work", "Essay.docx", { sourceId: "art-1" }), node("f1", "folder", "Labs"), node("w2", "work", "Notes.txt"), node("w3", "work", "Data.xlsx")],
  f1: [node("w4", "work", "Lab 1.docx")],
};

beforeEach(() => {
  tree.children.mockImplementation((id: string) => ({ nodes: rows[id] ?? [], status: "Exhausted", loadMore: vi.fn() }));
});
afterEach(cleanup);

describe("files in a folder on a computer", () => {
  it("lists folders first, opens an artifact, and opens a folder into the path", () => {
    render(<DeviceFolderBrowser rootNodeId="root" name="School" />);
    const names = screen.getAllByRole("checkbox", { name: /^Select / }).map((box) => box.getAttribute("aria-label")).filter((label) => label && label !== "Select everything here");
    expect(names).toEqual(["Select Labs", "Select Essay.docx", "Select Notes.txt", "Select Data.xlsx"]);
    expect(screen.getByRole("link", { name: "Essay.docx" }).getAttribute("href")).toBe("/library?artifactId=art-1");
    fireEvent.click(screen.getByRole("button", { name: "Labs" }));
    expect(screen.getByText("Lab 1.docx")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "School" }));
    expect(screen.getByText("Essay.docx")).toBeTruthy();
  });

  it("picks with shift for a range, sends the picks, and adds nothing until something is picked", () => {
    render(<DeviceFolderBrowser rootNodeId="root" name="School" />);
    expect(screen.queryByRole("button", { name: /Put in a workspace/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Essay.docx" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Data.xlsx" }), { shiftKey: true });
    expect(screen.getByText("3 selected")).toBeTruthy();
    expect(tree.placed).toEqual([
      [{ nodeId: "w1", name: "Essay.docx" }, { nodeId: "w2", name: "Notes.txt" }, { nodeId: "w3", name: "Data.xlsx" }],
      ["root"],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("button", { name: /Put in a workspace/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select everything here" }));
    expect(screen.getByText("4 selected")).toBeTruthy();
  });

  it("puts what is still on its way in one line each way, the rest behind a press", () => {
    const file = (workId: string, path: string) => ({ workId, path, direction: "toSpectra" as const });
    const backlog = { toComputer: [], conflict: [], problem: [], toSpectra: [file("a", "EE/Maths EE.docx"), file("b", "Notes.docx"), file("c", "Lab/Lab 2.docx")] };
    render(<DeviceFolderBrowser rootNodeId="root" name="School" backlog={backlog} />);
    const lines = screen.getByRole("list", { name: "Still to sync" });
    expect(lines.textContent).toContain("Edits on the way to Spectra");
    expect(screen.getByRole("link", { name: "Maths EE.docx" })).toBeTruthy();
    expect(screen.queryByText("Lab/Lab 2.docx")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 more" }));
    expect(screen.getByText("Lab/Lab 2.docx")).toBeTruthy();
  });

  it("says nothing about the backlog when everything matches", () => {
    render(<DeviceFolderBrowser rootNodeId="root" name="School" backlog={{ toComputer: [], toSpectra: [], conflict: [], problem: [] }} />);
    expect(screen.queryByRole("list", { name: "Still to sync" })).toBeNull();
  });

  it("says when a folder is still empty", () => {
    render(<DeviceFolderBrowser rootNodeId="empty" name="New" />);
    expect(screen.getByText("Nothing here yet. Files appear as they sync.")).toBeTruthy();
  });
});
