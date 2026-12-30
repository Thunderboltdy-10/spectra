// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { mergePreferenceValues } from "../settings/schema";
import { navigationHeld } from "../hooks/navigation-hold";
import { Setup, SetupMount } from "../onboarding/setup-mount";
import { setupScene } from "../onboarding/setup-scene";
import { SETUP_PLACES } from "../onboarding/setup-script";
import { desktopSetupBegun, offerDesktopSetup } from "../onboarding/setup-state";

/* Setup beside the app as a person meets it: it goes on, saves each answer, and can't be left or got stuck in. */

const remote = vi.hoisted(() => {
  const state = {
    layers: [] as { scope: "account"; values: Record<string, unknown>; updatedAt: number }[],
    path: "/home",
    listeners: new Set<() => void>(),
    routes: new Set<() => void>(),
    mutation: vi.fn(),
    calls: vi.fn(),
    push: vi.fn(),
  };
  const client = {
    mutation: state.mutation,
    watchQuery: () => ({
      localQueryResult: () => state.layers,
      onUpdate: (callback: () => void) => {
        state.listeners.add(callback);
        return () => void state.listeners.delete(callback);
      },
    }),
  };
  return { state, client };
});
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { createdAt: new Date("2026-12-20T00:00:00Z"), firstName: "Ana" } }), useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return { usePathname: () => useSyncExternalStore((change) => (remote.state.routes.add(change), () => void remote.state.routes.delete(change)), () => remote.state.path), useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) };
});
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvex: () => remote.client,
  useQuery: () => undefined,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    const call = (args: unknown) => remote.state.calls(getFunctionName(ref), args);
    return Object.assign(call, { withOptimisticUpdate: () => call });
  },
}));
vi.mock("../data/use-kept-query", () => ({ useQuery: () => null }));
vi.mock("../data/shared-queries", () => ({ useSchoolOnboardingStatus: () => ({ phase: "no_school" }) }));
vi.mock("../hooks/use-spectra-router", () => ({ useSpectraRouter: () => ({ push: remote.state.push }) }));
vi.mock("../bridge/client", async (original) => ({ ...(await original<typeof import("../bridge/client")>()), bridgePlatform: () => "windows" }));
vi.mock("../bridge/device-works", () => ({ useDeviceState: () => ({}) }));
vi.mock("../onboarding/setup-answers", async (original) => ({ ...(await original<typeof import("../onboarding/setup-answers")>()), DesktopApp: () => null, YourAccounts: () => null, YourClasses: () => null }));
vi.mock("../onboarding/setup-memory", async (original) => ({ ...(await original<typeof import("../onboarding/setup-memory")>()), OtherAi: () => <p>Another AI</p> }));
vi.mock("../onboarding/setup-picture", () => ({ WorkPicture: () => null, WorkspacePicture: () => null }));
vi.mock("../onboarding/setup-stage", () => ({ HelloStage: () => <h1>The stage</h1>, IslandStage: ({ onIsland }: { onIsland: (answer: { value: string; label: string }) => void }) => <button type="button" onClick={() => onIsland({ value: "icon,stay", label: "As my icon" })}>The island</button>, StageWords: () => null }));
vi.mock("../life/live-prism", () => ({ LivePrism: () => null }));
vi.mock("@/components/layout/feedback-button", () => ({ FeedbackButton: () => null }));
vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
vi.mock("../motion", async (original) => ({ ...(await original<typeof import("../motion")>()), useSpectraMotion: () => ({ reduced: true, disabled: true }) }));

// Its code is read once the page has settled; here it is here from the start.
beforeAll(async () => void (await Setup.prepare()), 40_000);

const at = (setupStep: string) => {
  remote.state.layers = [{ scope: "account", values: { integrations: { setupStatus: "pending", setupStep } }, updatedAt: 1 }];
};
const soon = { timeout: 5_000 };
const saved = () => remote.state.mutation.mock.calls.map(([, args]) => (args as { values: unknown }).values);

beforeEach(() => {
  at("");
  remote.state.path = "/home";
  remote.state.listeners.clear();
  remote.state.push.mockReset().mockImplementation((path: string) => {
    remote.state.path = path.split("?")[0]!;
    queueMicrotask(() => remote.state.routes.forEach((change) => change()));
  });
  remote.state.calls.mockReset().mockResolvedValue({});
  remote.state.mutation.mockReset().mockImplementation(async (_ref: unknown, args: { values: unknown }) => {
    remote.state.layers = [{ scope: "account", values: mergePreferenceValues(remote.state.layers[0]!.values, args.values) as Record<string, unknown>, updatedAt: Date.now() }];
    remote.state.listeners.forEach((callback) => callback());
  });
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem("spectra:preferences:account-migrated:v2", "true");
});
afterEach(cleanup);

it("goes to the page it talks about, holds the rest of the app there, and changes the real setting", async () => {
  at("brief");
  render(<SetupMount />);
  const eight = await screen.findByRole("button", { name: /^0?8:00/ }, soon);
  expect(remote.state.path).toBe("/home");
  expect(navigationHeld("/home")).toBe(false);
  expect(navigationHeld("/mail")).toBe(true);
  // Spectra for desktop is offered here: its file isn't a page to stray to.
  expect(navigationHeld("/desktop/download/windows")).toBe(false);
  expect(screen.queryByRole("button", { name: /skip|close|later/i })).toBeNull();
  fireEvent.click(eight);
  await waitFor(() => expect(saved()).toContainEqual(expect.objectContaining({ notifications: expect.objectContaining({ dailyBrief: true, dailyBriefTime: "08:00" }) })));
  expect(await screen.findByRole("group", { name: "Spaces to make" }, soon)).toBeTruthy();
  expect(remote.state.path).toBe("/library");
  expect(navigationHeld("/home")).toBe(true);
});

it("carries on after a reload with what was said, and can go back a question", async () => {
  at("library");
  remote.state.calls.mockImplementation(async (name: string) => (name === "proposals:offer" ? { proposalId: "one" } : {}));
  const first = render(<SetupMount />);
  const name = async () => screen.findByRole("textbox", { name: "Another space" }, soon);
  fireEvent.change(await name(), { target: { value: "Astronomy" } });
  fireEvent.click(screen.getByRole("button", { name: "Make it" }));
  await screen.findByRole("button", { name: "Makes sense" }, soon);
  expect(remote.state.calls).toHaveBeenCalledWith("proposals:offer", { make: [expect.objectContaining({ kind: "workspace", name: "Astronomy" })] });
  expect(remote.state.calls).toHaveBeenCalledWith("proposals:answer", { proposalId: "one", accept: true });
  first.unmount();
  render(<SetupMount />);
  await screen.findByRole("button", { name: "Makes sense" }, soon);
  expect(screen.getByText("Astronomy")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Back to the last question" }));
  expect(await name()).toBeTruthy();
  expect(screen.queryByText("Astronomy")).toBeNull();
});

it("shows the island after works, and not again to someone who saw it under the older order", async () => {
  at("work");
  const first = render(<SetupMount />);
  fireEvent.click(await screen.findByRole("button", { name: "Makes sense" }, soon));
  expect(setupScene().island).toBe(false);
  fireEvent.click(await screen.findByRole("button", { name: "The island" }, soon));
  expect(await screen.findByText("Another AI", {}, soon)).toBeTruthy();
  expect(setupScene().island).toBe(true);
  first.unmount();
  const kept = JSON.parse(window.localStorage.getItem("spectra.setup.progress.v1")!) as { step: string; answers: Record<string, unknown> };
  delete kept.answers.talk;
  window.localStorage.setItem("spectra.setup.progress.v1", JSON.stringify({ ...kept, step: "work", answers: { ...kept.answers, island: { value: "icon,stay", label: "As my icon" } } }));
  render(<SetupMount />);
  fireEvent.click(await screen.findByRole("button", { name: "Makes sense" }, soon));
  expect(await screen.findByText("Another AI", {}, soon)).toBeTruthy();
});

it("never keeps anyone where something fails: it says so, and can go on without", async () => {
  at("library");
  remote.state.calls.mockImplementation(async (name: string) => {
    if (name === "proposals:offer") throw new Error("Broken");
    return {};
  });
  render(<SetupMount />);
  fireEvent.change(await screen.findByRole("textbox", { name: "Another space" }, soon), { target: { value: "Astronomy" } });
  fireEvent.click(screen.getByRole("button", { name: "Make it" }));
  await screen.findByRole("alert", {}, soon);
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByRole("button", { name: "Makes sense" }, soon)).toBeTruthy();
});

it("isn't there for an account that is done, until its computer is seen for the first time", async () => {
  remote.state.layers = [{ scope: "account", values: { integrations: { setupStatus: "done" } }, updatedAt: 1 }];
  render(<SetupMount />);
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 60))));
  expect(document.querySelector(".setup")).toBeNull();
  act(() => offerDesktopSetup());
  expect(await screen.findByText("I'm on this computer now.", {}, soon)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Let's go" }));
  expect(await screen.findByRole("button", { name: "Pick a folder" }, soon)).toBeTruthy();
  expect(remote.state.path).toBe(SETUP_PLACES.folders!.path);
  // The account's own place in Setup isn't touched by it.
  expect(saved()).not.toContainEqual(expect.objectContaining({ integrations: expect.objectContaining({ setupStep: expect.anything() }) }));
});

it("keeps the desktop part begun when it is left after the storage question", async () => {
  remote.state.layers = [{ scope: "account", values: { integrations: { setupStatus: "done" } }, updatedAt: 1 }];
  const { unmount } = render(<SetupMount />);
  act(() => offerDesktopSetup());
  await screen.findByRole("button", { name: "Pick a folder" }, soon).catch(() => fireEvent.click(screen.getByRole("button", { name: "Let's go" })));
  const kept = () => JSON.parse(window.localStorage.getItem("spectra.setup.progress.v1")!) as { step: string; answers: Record<string, unknown> };
  expect(desktopSetupBegun()).toBe(true);
  unmount();
  // Carried on at the question about storage, with a model still to choose after it.
  window.localStorage.setItem("spectra.setup.progress.v1", JSON.stringify({ ...kept(), step: "storage", answers: { ...kept().answers, plans: { value: "claude", label: "Claude" } } }));
  render(<SetupMount />);
  fireEvent.click(await screen.findByRole("button", { name: /^Online/ }, soon));
  await waitFor(() => expect(kept().step).toBe("model"));
  expect(saved()).not.toContainEqual(expect.objectContaining({ integrations: expect.objectContaining({ desktopSetup: "done" }) }));
});
