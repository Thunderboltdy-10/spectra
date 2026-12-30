// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spectraBus } from "@/features/spectra/events";
import { LayoutPlace } from "@/features/spectra/shell/layout-profile";
import { usePhoneScene } from "@/features/spectra/shell/phone";
import { asPhone } from "@/test/phone";
import { PhoneBar } from "./phone-bar";

const route = vi.hoisted(() => ({ pathname: "/calendar", search: new URLSearchParams(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname, useRouter: () => ({ push: route.push }), useSearchParams: () => route.search }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode } & { prefetch?: boolean }) => {
    delete props.prefetch;
    return <a {...props}>{children}</a>;
  },
}));
vi.mock("@/features/spectra/hooks/use-spectra-router", () => ({ useSpectraRouter: () => ({ push: route.push, replace: vi.fn() }) }));
vi.mock("./account-menu", () => ({ AccountMenu: () => <button type="button">Account menu</button> }));
vi.mock("./use-shell-notifications", () => ({
  useShellNotifications: () => ({ items: [], unreadCount: 0, loading: false, refresh: vi.fn(), markAllRead: vi.fn(), markRead: vi.fn() }),
}));
vi.mock("@/features/spectra/administration/api", () => ({ getAdministration: async () => null }));
vi.mock("@/features/spectra/data/api", () => ({ getSpectraThreads: async () => ({ threads: [] }), keptSpectraThreads: () => null }));
vi.mock("@/features/spectra/island/run-tabs", () => ({ useRunTabs: () => [], isActiveRunStatus: () => false, isWorkingRunStatus: (status: string) => status === "running", isAskingRunStatus: (status: string) => status === "awaiting_input" }));
vi.mock("@/features/spectra/data/use-catalog-pages", () => ({ useWorkspaceCatalog: () => ({ items: [] }) }));
vi.mock("@/features/spectra/components/catalog-progress", () => ({ CatalogProgress: () => null }));
vi.mock("convex/react", () => ({ useAction: () => async () => ({ results: [] }), useConvex: () => ({ query: async () => [], mutation: async () => null }), useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }), useQuery: () => undefined, useMutation: () => vi.fn() }));
vi.mock("@/features/spectra/organization/tree-client", () => ({ useTreeQuickView: () => ({ nodes: [] }) }));

const settings = vi.hoisted(() => ({ railOrder: [] as string[] }));
vi.mock("@/features/spectra/settings/preference-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/spectra/settings/preference-store")>();
  const { DEFAULT_SPECTRA_PREFERENCES: usual } = await import("@/features/spectra/settings/schema/preferences");
  return { ...actual, useSpectraPreferences: () => ({ preferences: { ...usual, appearance: { ...usual.appearance, railOrder: settings.railOrder } } }) };
});
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

let leave = () => {};
beforeEach(() => {
  route.pathname = "/calendar";
  settings.railOrder = [];
  route.push.mockClear();
  window.localStorage.clear();
  leave = asPhone();
});
afterEach(() => {
  cleanup();
  leave();
});

const bar = () => screen.getByLabelText("Main destinations");
const names = () => within(bar()).getAllByRole("link", { hidden: true }).map((link) => link.textContent);
const draw = (ui: ReactNode = <PhoneBar />) => act(async () => void render(ui));

describe("the bar at the foot of a phone", () => {
  it("holds the first three places of the rail and marks the one that is open", async () => {
    await draw();
    expect(names()).toEqual(["Home", "Library", "Calendar"]);
    expect(within(bar()).getByRole("link", { current: "page" }).textContent).toBe("Calendar");
    expect(within(bar()).getByRole("button", { name: "More" })).toBeTruthy();
  });

  it("follows the order the person gave their rail", async () => {
    settings.railOrder = ["mail", "calendar", "home", "library", "school"];
    await draw();
    expect(names().slice(0, 2)).toEqual(["Mail", "Calendar"]);
  });

  it("has a fourth place where there is no prism to stand in the middle", async () => {
    await draw(
      <LayoutPlace place="host-panel">
        <PhoneBar />
      </LayoutPlace>,
    );
    expect(names()).toEqual(["Home", "Library", "Calendar", "Mail"]);
  });

  it("keeps the rest of the rail under More, which leaves once something there is chosen", async () => {
    const search = vi.fn();
    const off = spectraBus.on("shell.openCommandBar", search);
    await draw();
    fireEvent.click(within(bar()).getByRole("button", { name: "More" }));
    const more = screen.getByRole("dialog", { name: "More" });
    const rest = within(within(more).getByRole("navigation", { name: "More destinations" })).getAllByRole("link").map((link) => link.textContent);
    expect(rest).toEqual(expect.arrayContaining(["Mail", "Agents", "Connections"]));
    expect(rest).not.toContain("Home");
    expect(within(more).getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
    fireEvent.click(within(more).getByRole("button", { name: "Search" }));
    expect(search).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    off();
  });

  it("marks More while a page without a place of its own is open", async () => {
    route.pathname = "/connections";
    await draw();
    expect(within(bar()).queryByRole("link", { current: "page" })).toBeNull();
    expect(within(bar()).getByRole("button", { name: "More" }).hasAttribute("data-current")).toBe(true);
  });

  it("makes way for a work or a thread that fills the screen", async () => {
    const Work = ({ open }: { open: boolean }) => {
      usePhoneScene("work", open);
      return <PhoneBar />;
    };
    const view = render(<Work open />);
    await act(async () => {});
    expect(bar().hidden).toBe(true);
    expect(document.documentElement.dataset.spectraScene).toBe("work");
    await act(async () => view.rerender(<Work open={false} />));
    expect(bar().hidden).toBe(false);
    expect(document.documentElement.dataset.spectraScene).toBeUndefined();
  });
});
