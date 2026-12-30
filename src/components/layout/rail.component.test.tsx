// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spectraBus } from "@/features/spectra/events";
import { forgetListedWorks } from "@/features/spectra/threads/work-list";
import { activeRailDestination, inRailOrder, RAIL_DESTINATIONS } from "@/features/spectra/app-map";
import { Rail } from "./rail";

const route = vi.hoisted(() => ({ pathname: "/calendar", push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname, useRouter: () => ({ push: route.push }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode } & { prefetch?: boolean }) => {
    delete props.prefetch;
    return <a {...props}>{children}</a>;
  },
}));
vi.mock("@/features/spectra/hooks/use-spectra-router", () => ({ useSpectraRouter: () => ({ push: route.push, replace: vi.fn() }) }));
vi.mock("@/components/spectra-prism-optic", () => ({ PrismLoader: () => null }));
vi.mock("@/components/ui/dropdown-menu", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const Nothing = () => null;
  return { DropdownMenu: Pass, DropdownMenuTrigger: Pass, DropdownMenuContent: Nothing, DropdownMenuItem: Nothing, DropdownMenuLabel: Nothing, DropdownMenuSeparator: Nothing, DropdownMenuRadioGroup: Nothing, DropdownMenuRadioItem: Nothing };
});
vi.mock("./account-menu", () => ({ AccountMenu: () => <button type="button">Account menu</button> }));
vi.mock("./use-shell-notifications", () => ({
  useShellNotifications: () => ({ items: [], unreadCount: 0, loading: false, refresh: vi.fn(), markAllRead: vi.fn(), markRead: vi.fn() }),
}));
vi.mock("@/features/spectra/administration/api", () => ({ getAdministration: async () => null }));
const threadRows = vi.hoisted(() => ({ threads: [] as Array<Record<string, unknown>> }));
vi.mock("@/features/spectra/data/api", () => ({ getSpectraThreads: async () => ({ threads: threadRows.threads }), keptSpectraThreads: () => null }));
vi.mock("@/features/spectra/island/run-tabs", () => ({ useRunTabs: () => runs.tabs, isActiveRunStatus: () => false, isWorkingRunStatus: (status: string) => status === "running", isAskingRunStatus: (status: string) => status === "awaiting_input" }));
vi.mock("@/features/spectra/data/use-catalog-pages", () => ({ useWorkspaceCatalog: () => ({ items: [] }) }));
vi.mock("@/features/spectra/components/catalog-progress", () => ({ CatalogProgress: () => null }));
const runs = vi.hoisted(() => ({ tabs: [] as Array<Record<string, unknown>> }));
const works = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
vi.mock("convex/react", () => ({ useAction: () => async () => ({ results: [] }), useConvex: () => ({ query: async () => works.rows, watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined }), mutation: async () => null }), useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }), useQuery: () => undefined, useMutation: () => vi.fn() }));
vi.mock("@/features/spectra/organization/tree-client", () => ({ useTreeQuickView: () => ({ nodes: [] }) }));

beforeEach(() => {
  route.pathname = "/calendar";
  route.push.mockClear();
  works.rows = [];
  runs.tabs = [];
  forgetListedWorks();
  threadRows.threads = [];
  window.localStorage.clear();
  delete document.documentElement.dataset.spectraSidebarCollapsed;
});
afterEach(() => cleanup());

describe("the rail", () => {
  it("lists the destinations in SHELL.md's order, then the admin pages for those who hold them", () => {
    expect(RAIL_DESTINATIONS.map((destination) => destination.label)).toEqual(["Home", "Library", "Calendar", "Mail", "School", "Agents", "Connections", "Profile", "School admin", "Superadmin"]);
    expect(RAIL_DESTINATIONS.map((destination) => destination.group)).toEqual(["main", "main", "main", "main", "main", "tools", "tools", "tools", "admin", "admin"]);
  });

  it("puts a page the person's own order doesn't know after its usual neighbour", () => {
    const pages = ["home", "library", "school", "code", "mail"].map((key) => ({ key, group: "main" as const }));
    expect(inRailOrder(pages, ["school", "home", "mail"]).map(({ key }) => key)).toEqual(["school", "code", "home", "library", "mail"]);
    expect(inRailOrder(pages, []).map(({ key }) => key)).toEqual(["home", "library", "school", "code", "mail"]);
  });

  it("marks the current destination", () => {
    expect(activeRailDestination("/home")).toBe("home");
    expect(activeRailDestination("/chat")).toBe("home");
    expect(activeRailDestination("/workspace")).toBe("library");
    expect(activeRailDestination("/workspace/abc")).toBe("library");
    expect(activeRailDestination("/managebac")).toBe("school");
    expect(activeRailDestination("/profile")).toBe("profile");
    expect(activeRailDestination("/settings")).toBeNull();
  });

  it("lists each work once, last worked on first, with a helper only while it is at it", async () => {
    const work = (id: string, title: string, workedAt: number, status = "active") => ({ workUnitId: id, title, status, mainThreadId: `chat-${id}`, workedAt, artifactIds: [] });
    works.rows = [work("w1", "History essay", 10), work("w2", "Economics IA", 20), work("w3", "Old project", 30, "completed")];
    threadRows.threads = [
      { _id: "chat-w1", title: "History essay", status: "active", workUnitId: "w1", workRole: "main", updatedAt: 10 },
      { _id: "before", title: "First ideas", status: "active", workUnitId: "w1", workRole: "earlier", updatedAt: 9 },
      { _id: "t1", title: "Loose question", status: "active", updatedAt: 5 },
    ];
    runs.tabs = [{ runId: "r1", threadId: "chat-w2", workUnitId: "w2", run: { status: "completed" }, helpers: [{ threadId: "h1", name: "Source finder" }] }];
    await act(async () => {
      render(<Rail />);
    });
    const list = screen.getByRole("region", { name: "Work" });
    expect([...list.querySelectorAll("[data-rail-work]")].map((row) => row.getAttribute("data-rail-work"))).toEqual(["w2", "w1"]);
    expect(screen.getByRole("button", { name: "Source finder" })).toBeTruthy();
    // An earlier chat is kept under its work, never beside the loose ones.
    expect(screen.queryByText("First ideas")).toBeNull();
    expect(screen.getByRole("link", { name: /Loose question/ })).toBeTruthy();
  });

  it("lists recent threads that open as their own page, and starts a new one in place", async () => {
    threadRows.threads = [{ _id: "t1", title: "Essay plan", status: "active", updatedAt: Date.now() }];
    const composed = vi.fn();
    const off = spectraBus.on("island.compose", composed);
    await act(async () => {
      render(<Rail />);
    });
    expect((await screen.findByRole("link", { name: /Essay plan/ })).getAttribute("href")).toBe("/home?threadId=t1");
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    expect(composed).toHaveBeenCalledWith({ fresh: true });
    off();
  });

  it("collapses to icons, remembers the choice, and publishes the geometry", async () => {
    const layout = vi.fn();
    const off = spectraBus.on("shell.sidebarLayout", layout);
    await act(async () => {
      render(<Rail />);
    });
    expect(document.documentElement.dataset.spectraSidebarCollapsed).toBe("false");
    expect(screen.getByText("Library")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse the rail" }));
    expect(document.documentElement.dataset.spectraSidebarCollapsed).toBe("true");
    expect(window.localStorage.getItem("spectra:sidebar-collapsed")).toBe("true");
    expect(layout).toHaveBeenCalledWith({ collapsed: true });
    // Collapsed, the names stay for assistive technology only.
    expect(screen.getByText("Library").className).toContain("sr-only");
    fireEvent.click(screen.getByRole("button", { name: "Open the rail" }));
    expect(document.documentElement.dataset.spectraSidebarCollapsed).toBe("false");
    off();
  });

  it("rails itself while a page is crowded, without rewriting the preference", async () => {
    await act(async () => {
      render(<Rail />);
    });
    act(() => spectraBus.emit("shell.sidebarCrowd", { crowded: true }));
    expect(document.documentElement.dataset.spectraSidebarCollapsed).toBe("true");
    expect(window.localStorage.getItem("spectra:sidebar-collapsed")).toBeNull();
    act(() => spectraBus.emit("shell.sidebarCrowd", { crowded: false }));
    expect(document.documentElement.dataset.spectraSidebarCollapsed).toBe("false");
  });
});
