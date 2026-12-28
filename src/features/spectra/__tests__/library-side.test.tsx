// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "../organization/tree-client";

const tree = vi.hoisted(() => ({ folders: {} as Record<string, TreeNode[]>, files: {} as Record<string, TreeNode[]>, placement: null as null | { node: TreeNode; ancestors: TreeNode[] } }));
vi.mock("../organization/tree-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../organization/tree-client")>();
  const page = (nodes: TreeNode[] = []) => ({ nodes, results: nodes, status: "Exhausted" as const, loadMore: () => {}, isLoading: false, active: false });
  return {
    ...actual,
    useTreeContainers: (parentId: string | null) => page(tree.folders[parentId ?? "top"]),
    useTreeChildren: (parentId: string | null) => page(tree.files[parentId ?? "top"]),
    useTreePlacement: () => tree.placement,
  };
});
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useQuery: () => undefined,
  useMutation: () => vi.fn(async () => ({})),
  useConvex: () => ({}),
}));
vi.mock("../bridge/folder-issues", () => ({ FolderIssueMark: () => null, FolderIssuesProvider: ({ children }: { children: ReactNode }) => children }));

import { useSpectraPreferences } from "../settings/preference-store";
import { LibrarySideElsewhere, LibrarySideFrame } from "../organization/library-side";
import { LayoutPlace } from "../shell/layout-profile";
import { LibrarySideToggle, askLibraryView, takeLibraryView, useLibrarySide } from "../organization/library-side-store";

const node = (nodeId: string, name: string, extra: Partial<TreeNode> = {}): TreeNode =>
  ({ nodeId, parentId: null, kind: "folder", name, orderKey: nodeId, pinned: false, isContainer: true, childCount: 1, createdAt: 0, updatedAt: 0, activityAt: 0, ...extra }) as TreeNode;
const essay = node("n1", "Essay", { kind: "work", isContainer: false, sourceId: "a1", source: { updatedAt: 0, available: true, owned: true, shared: false } } as Partial<TreeNode>);

function Page({ onGo = vi.fn(), onOpen = vi.fn() }) {
  return (
    <>
      <LibrarySideToggle />
      <LibrarySideFrame elsewhere={<LibrarySideElsewhere artifactId="a1" onGo={onGo} onOpen={onOpen} />}>
        <p>The artifact</p>
      </LibrarySideFrame>
    </>
  );
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  window.localStorage.clear();
  useLibrarySide.setState({ open: true, expanded: new Set(), drive: null });
  tree.folders = { top: [node("f1", "Coursework"), node("w1", "Physics", { kind: "workspace", workspace: { workspaceId: "ws1" } } as Partial<TreeNode>)] };
  tree.files = { f1: [essay] };
  tree.placement = { node: essay, ancestors: [tree.folders.top![0]!] };
});
afterEach(cleanup);

describe("the Library's side over a work or an artifact", () => {
  it("unfolds only what the person unfolds, and keeps it from one page to the next", () => {
    const first = render(<Page />);
    expect(screen.queryByTitle("Essay")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Coursework" }));
    expect(screen.getByTitle("Essay")).toBeTruthy();
    first.unmount();
    render(<Page />);
    expect(screen.getByTitle("Essay")).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem("spectra.library.side-open")!)).toEqual(["f1"]);
  });

  it("opens what is pressed, and says which workspace a place is in", () => {
    const onGo = vi.fn();
    const onOpen = vi.fn();
    useLibrarySide.setState({ expanded: new Set(["f1"]) });
    render(<Page onGo={onGo} onOpen={onOpen} />);
    fireEvent.click(screen.getByTitle("Essay"));
    expect(onOpen).toHaveBeenCalledWith("a1");
    fireEvent.click(screen.getByText("Physics"));
    expect(onGo).toHaveBeenLastCalledWith({ kind: "folder", nodeId: null }, "ws1");
    fireEvent.click(screen.getByRole("button", { name: "Works" }));
    expect(onGo).toHaveBeenLastCalledWith({ kind: "only", what: "works" }, undefined);
  });

  it("hides and shows from one button, and remembers it", () => {
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "Hide the sidebar" }));
    expect(screen.queryByText("Coursework")).toBeNull();
    expect(window.localStorage.getItem("spectra.library.quick-pane")).toBe("closed");
    fireEvent.click(screen.getByRole("button", { name: "Show the sidebar" }));
    expect(screen.getByText("Coursework")).toBeTruthy();
  });

  it("keeps its options in the order they were put in", () => {
    const { result } = renderHook(() => useSpectraPreferences());
    render(<Page />);
    act(() => void result.current.update("appearance", { librarySideOrder: ["works", "home"] }));
    const names = [...document.querySelectorAll("[data-reorder-item]")].map((item) => item.textContent);
    expect(names).toEqual(["Works", "Library", "Recent", "Favorites", "Shared", "Workspaces"]);
  });

  it("hands over a view asked for from elsewhere once", () => {
    askLibraryView({ kind: "trash" });
    expect(takeLibraryView()).toEqual({ kind: "trash" });
    expect(takeLibraryView()).toBeNull();
  });

  it("stands beside the Library in a narrow window, and gives its room to an artifact opened there", () => {
    const wide = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 780 } as DOMRect);
    const frame = (artifactOpen: boolean) => <LibrarySideFrame elsewhere={null} artifactOpen={artifactOpen}>{null}</LibrarySideFrame>;
    const { container, rerender } = render(frame(false));
    const side = () => container.querySelector("aside")!;
    expect(side().hidden).toBe(false);
    rerender(frame(true));
    expect(side().hidden).toBe(true);
    rerender(frame(false));
    expect(side().hidden).toBe(false);
    wide.mockRestore();
  });

  it("starts closed beside a chat, and stays open there once opened", () => {
    const page = () => render(<LayoutPlace place="host-panel"><Page /></LayoutPlace>);
    const first = page();
    expect(first.container.querySelector("aside")!.hidden).toBe(true);
    fireEvent.click(first.container.querySelector("[data-library-side-toggle]")!);
    expect(first.container.querySelector("aside")!.hidden).toBe(false);
    first.unmount();
    expect(page().container.querySelector("aside")!.hidden).toBe(false);
  });
});
