// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { mergePreferenceValues } from "../settings/schema";
import { Setup, SetupMount } from "../onboarding/setup-mount";
import { SchoolSetupMount } from "../school/school-setup-mount";

const remote = vi.hoisted(() => {
  const state = {
    layers: [{ scope: "account" as const, values: { integrations: { setupStatus: "pending", setupStep: "classes", classShelvesStatus: "chosen", classShelfRecordIds: ["biology"] } }, updatedAt: 1 }],
    createdAt: new Date("2026-11-17T00:00:00Z"),
    listeners: new Set<() => void>(), phase: "ready", mutation: vi.fn(), request: vi.fn(),
  };
  const client = {
    mutation: state.mutation,
    watchQuery: () => ({
      localQueryResult: () => state.layers,
      onUpdate: (callback: () => void) => {
        state.listeners.add(callback);
        return () => { state.listeners.delete(callback); };
      },
    }),
  };
  return { state, client };
});
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { createdAt: remote.state.createdAt } }) }));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvex: () => remote.client,
  useMutation: () => vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../data/use-kept-query", () => ({ useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
  getFunctionName(ref) === "managebac:onboardingStatus" ? { phase: remote.state.phase } : { kinds: [] },
}));
vi.mock("../hooks/use-spectra-router", () => ({ useSpectraRouter: () => ({ push: vi.fn() }) }));
vi.mock("../connections/assistant-connection", () => ({ HOSTS: [{ name: "ChatGPT", after: [] }, { name: "Claude", after: [] }], useAssistantAddress: () => "https://spectra.test/mcp", useAssistantGrants: () => () => [], AssistantSteps: () => <p>Its steps</p> }));
vi.mock("../bridge/availability", () => ({ useBridgeAvailability: () => "not-installed", SAFARI_BRIDGE_REASON: "" }));
vi.mock("../devices/this-mac", () => ({ sealedBrowser: () => false }));
vi.mock("../onboarding/bridge-flow", () => ({ BridgeFlow: () => null }));
vi.mock("../bridge/network-permission", () => ({ useNetworkPermission: () => "granted", NETWORK_PERMISSION_FIX: "" }));
vi.mock("../bridge/client", () => ({ bridgePlatform: () => "windows", bridgeDownloadUrl: () => null, setBridgeRemovedHere: vi.fn() }));
vi.mock("../devices/pairing", () => {
  const pairing = { subscribe: () => () => {}, get: () => idle, reset: vi.fn(), cancel: vi.fn() };
  const idle = { phase: "idle" };
  return { devicePairing: () => pairing };
});
vi.mock("../devices/bridge-install-steps", () => ({ BridgeInstallSteps: () => null }));
vi.mock("../devices/pairing-panel", () => ({ PairingPanel: () => null }));
vi.mock("../devices/work-home-choice", () => ({ WorkHomeChoice: () => null }));
vi.mock("../profile/passport-import", () => ({ PassportImport: ({ only }: { only: string }) => <p>Import from {only}</p>, useBrought: () => () => null }));
vi.mock("../ai/provider-setup", () => ({ SubscriptionSetup: () => null }));
vi.mock("../ai/use-agent-runtime", () => ({ useAgentRuntime: () => ({ status: null }) }));
vi.mock("../island/phone-rest", () => ({ useIslandShowcase: () => {} }));
vi.mock("@/components/layout/feedback-button", () => ({ FeedbackButton: () => null }));
vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn(), toggleTheme: vi.fn() }) }));
vi.mock("../school/use-class-book", () => ({ inkStyle: () => ({}), useClassBook: () => ({ classes: [], of: () => null }) }));

// Its code is read once the page has settled; here it is here from the start.
beforeAll(async () => void (await Setup.prepare()));

const choice = { classShelvesStatus: "chosen", classShelfRecordIds: ["biology"] };
function answerClasses() { fireEvent.click(screen.getByRole("button", { name: "Use selected classes" })); }
const accountsHeading = { name: "Bring in your accounts" };
function accountsVisible() { expect(screen.getByRole("heading", accountsHeading)).toBeTruthy(); }
beforeEach(() => {
  remote.state.createdAt = new Date("2026-11-17T00:00:00Z");
  remote.state.phase = "ready";
  remote.state.layers = [{ scope: "account", values: { integrations: { setupStatus: "pending", setupStep: "classes", ...choice } }, updatedAt: 1 }];
  remote.state.listeners.clear();
  remote.state.mutation.mockReset().mockImplementation(async (_ref: unknown, args: { values: unknown }) => {
    remote.state.layers = [{ scope: "account", values: mergePreferenceValues(remote.state.layers[0].values, args.values) as typeof remote.state.layers[0]["values"], updatedAt: 2 }];
    remote.state.listeners.forEach(callback => callback());
  });
  remote.state.request.mockReset().mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") return new Response(JSON.stringify({ selectionRevision: 3 }));
    return new Response(JSON.stringify({ integration: {}, selectionRevision: 2, classes: [{ recordId: "biology", title: "Biology", selected: true, workspaceId: "existing-workspace" }] }));
  });
  vi.stubGlobal("fetch", remote.state.request);
  window.localStorage.clear();
  window.localStorage.setItem("spectra:preferences:account-migrated:v2", "true");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("advances an existing account immediately with one combined save and stays on Bridge after acknowledgement and remount", async () => {
  let resolve!: () => void;
  remote.state.mutation.mockImplementation((_ref: unknown, args: { values: unknown }) => new Promise<void>(done => {
    resolve = () => {
      remote.state.layers = [{ scope: "account", values: mergePreferenceValues(remote.state.layers[0].values, args.values) as typeof remote.state.layers[0]["values"], updatedAt: 2 }];
      remote.state.listeners.forEach(callback => callback());
      done();
    };
  }));
  const view = render(<SetupMount />);
  await screen.findByRole("button", { name: "Use selected classes" });
  answerClasses();
  accountsVisible();
  expect(remote.state.request).toHaveBeenCalledTimes(1); // Class list only: no selection rebuild or sync.
  expect(remote.state.mutation).toHaveBeenCalledTimes(1);
  expect(remote.state.mutation.mock.calls[0][1].values).toEqual({ integrations: { ...choice, setupStep: "accounts" } });
  await act(async () => resolve());
  accountsVisible();
  view.unmount();
  render(<SetupMount />);
  await screen.findByRole("heading", accountsHeading);
});

it("still confirms a new account with the server before advancing, even if its selection is unchanged", async () => {
  remote.state.phase = "choose_classes";
  let saved!: () => void;
  remote.state.request.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (!init) return new Response(JSON.stringify({ integration: {}, selectionRevision: 2, classes: [{ recordId: "biology", title: "Biology", selected: true }] }));
    if (JSON.parse(init.body as string).action === "selectClasses") return new Promise<Response>(resolve => { saved = () => resolve(new Response(JSON.stringify({ selectionRevision: 3 }))); });
    return new Response("{}");
  });
  render(<SetupMount />);
  await screen.findByRole("button", { name: "Use selected classes" });
  answerClasses();
  expect(screen.getByRole("heading", { name: "Choose this year's classes" })).toBeTruthy();
  expect(remote.state.mutation).not.toHaveBeenCalled();
  await waitFor(() => expect(saved).toBeTypeOf("function"));
  await act(async () => saved());
  accountsVisible();
  expect(remote.state.mutation).toHaveBeenCalledTimes(1);
});


it("saves changed choices for an existing account instead of taking the unchanged fast path", async () => {
  render(<SetupMount />);
  await screen.findByRole("button", { name: "Use selected classes" });
  fireEvent.click(screen.getByRole("option", { name: /Biology/ }));
  fireEvent.click(screen.getByRole("button", { name: "Continue without classes" }));
  await screen.findByRole("heading", accountsHeading);
  const submission = remote.state.request.mock.calls.find(([, init]) => init?.method === "POST");
  expect(JSON.parse(submission![1].body)).toMatchObject({ action: "selectClasses", recordIds: [], expectedRevision: 2 });
  expect(remote.state.mutation.mock.calls[0][1].values).toEqual({ integrations: {
    classShelvesStatus: "skipped", classShelfRecordIds: [], setupStep: "accounts",
  } });
});

it("shows a failed progress save and lets the user retry", async () => {
  remote.state.mutation.mockRejectedValueOnce(new Error("offline"));
  render(<SetupMount />);
  await screen.findByRole("button", { name: "Use selected classes" });
  answerClasses();
  expect((await screen.findByRole("alert")).textContent).toContain("Settings could not be saved");
  expect(screen.getByRole("heading", { name: "Choose this year's classes" })).toBeTruthy();
  await screen.findByRole("button", { name: "Use selected classes" });
  await act(async () => answerClasses());
  accountsVisible();
  expect(remote.state.mutation).toHaveBeenCalledTimes(2);
});


it.each(["classes", "bridge", ""])("does not show Setup for an existing account with saved step '%s'", async (setupStep) => {
  remote.state.createdAt = new Date("2026-11-15T00:00:00Z");
  remote.state.layers[0].values.integrations.setupStep = setupStep;
  const view = render(<SetupMount />);
  await act(async () => {});
  expect(view.container.querySelector(".spectra-setup")).toBeNull();
  expect(remote.state.request).not.toHaveBeenCalled();
  expect(remote.state.mutation).not.toHaveBeenCalled();
});


it("does not replace Setup with the old class-choice popup for an existing account", async () => {
  remote.state.createdAt = new Date("2026-11-15T00:00:00Z");
  remote.state.phase = "choose_classes";
  remote.state.layers[0].values.integrations.classShelvesStatus = "pending";
  render(<><SetupMount /><SchoolSetupMount /></>);
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(remote.state.request).not.toHaveBeenCalled();
});

it("moves past Spectra for desktop with Later and stays there after acknowledgement and remount", async () => {
  remote.state.layers[0].values.integrations.setupStep = "bridge";
  let resolve!: () => void;
  remote.state.mutation.mockImplementation((_ref: unknown, args: { values: unknown }) => new Promise<void>(done => {
    resolve = () => {
      remote.state.layers = [{ scope: "account", values: mergePreferenceValues(remote.state.layers[0].values, args.values) as typeof remote.state.layers[0]["values"], updatedAt: 2 }];
      remote.state.listeners.forEach(callback => callback());
      done();
    };
  }));
  const view = render(<SetupMount />);
  // An older Setup's saved step resumes at the screen that now holds it.
  await screen.findByRole("heading", { name: "Put Spectra for desktop on this computer" });
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  const tryIt = { name: "Meet the island" };
  await screen.findByRole("heading", tryIt);
  expect(remote.state.mutation.mock.calls.at(-1)![1].values).toEqual({ integrations: { setupStep: "try" } });
  await act(async () => resolve());
  expect(screen.getByRole("heading", tryIt)).toBeTruthy();
  // An older answer echoing back afterwards does not send them back.
  const acknowledged = remote.state.layers;
  remote.state.layers = [{ scope: "account", values: { integrations: { setupStatus: "pending", setupStep: "bridge", ...choice } }, updatedAt: 1 }];
  await act(async () => remote.state.listeners.forEach(callback => callback()));
  expect(screen.getByRole("heading", tryIt)).toBeTruthy();
  remote.state.layers = acknowledged;
  view.unmount();
  render(<SetupMount />);
  await screen.findByRole("heading", tryIt);
});

it("shows every way their AI and Spectra work together, and takes their plan straight to the desktop app", async () => {
  remote.state.layers[0].values.integrations.setupStep = "assistants";
  render(<SetupMount />);
  await screen.findByRole("heading", { name: "Do you already use an AI?" });
  // Another AI can only hand over what it knows.
  fireEvent.click(screen.getByRole("button", { name: /Another AI/ }));
  fireEvent.click(screen.getByRole("button", { name: /Bring over what it knows about you/ }));
  expect(screen.getByText("Import from Other")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /plan in Spectra/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Claude/ }));
  fireEvent.click(screen.getByRole("button", { name: /Open Spectra in Claude/ }));
  expect(screen.getByText("Its steps")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Use your Claude plan in Spectra/ }));
  fireEvent.click(screen.getByRole("button", { name: "Set up Spectra for desktop" }));
  await screen.findByRole("heading", { name: "Put Spectra for desktop on this computer" });
  // The rest of Setup still follows it.
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  await screen.findByRole("heading", { name: "Choose this year's classes" });
});

it("finishes from any screen with Finish later", async () => {
  remote.state.layers[0].values.integrations.setupStep = "welcome";
  render(<SetupMount />);
  await screen.findByRole("heading", { name: "Welcome to Spectra" });
  fireEvent.click(screen.getByRole("button", { name: "Finish later" }));
  await waitFor(() => expect(remote.state.mutation).toHaveBeenCalled());
  expect(remote.state.mutation.mock.calls.at(-1)![1].values).toEqual({ integrations: { setupStatus: "done", setupStep: "" } });
});
