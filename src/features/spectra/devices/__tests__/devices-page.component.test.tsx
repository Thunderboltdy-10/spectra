// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BridgeStatus } from "../../bridge/client";
import type { CloudOverview } from "../devices-model";
import { createPairing, type Pairing } from "../pairing";
import { bindAccountStorageScope } from "@/lib/account-storage";

const NOW = Date.now();

const h = vi.hoisted(() => ({
  local: null as unknown as Record<string, unknown>,
  cloud: null as unknown,
  requestPairing: vi.fn(),
  revokeDevice: vi.fn(),
  overrideAccount: vi.fn(),
  updatePreferences: vi.fn(),
  runLocalDeviceAction: vi.fn(),
  unpairBridge: vi.fn(),
  officeRecents: vi.fn(),
  openOffice: vi.fn(),
  pairing: null as unknown as Pairing,
  backlog: undefined as unknown,
}));

vi.mock("convex/react", () => ({
  useConvex: () => ({ query: vi.fn(async () => []) }),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQueries: (request: Record<string, unknown>) => ("backlog" in request ? { backlog: h.backlog } : {}),
  useQuery: (ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const name = String((ref as { _name?: string })?._name ?? ref);
    if (/deviceWorks|deviceMoves|bridge:hub|needsYou|sourceMounts/.test(name)) return undefined;
    if (/bridge:syncedNodes/.test(name)) return [{ grantId: "grant_a", relativePath: "Labs/Results.xlsx", nodeId: "results" }];
    if (/connections:list/.test(name)) return { sources: [], syncedRoots: [] };
    if (/cloudConnections:activity/.test(name)) return { rows: [], more: false };
    if (/cloudConnections:overview/.test(name)) return { connections: [] };
    if (/identity:session/.test(name)) return { catalog: { accountId: "account", schoolId: "school", membershipId: "membership" }, hasDevice: true };
    return /syncPolicy/.test(name) ? { contentDirection: "manual" } : h.cloud;
  },
  useMutation: (ref: unknown) => {
    const name = String((ref as { _name?: string })?._name ?? ref);
    if (/requestPairing/.test(name)) return h.requestPairing;
    if (/revokeDevice/.test(name)) return h.revokeDevice;
    return h.overrideAccount;
  },
}));
vi.mock("../../../../../convex/_generated/api", () => {
  const ref = (name: string) => ({ _name: name });
  return {
    api: {
      bridge: { syncBacklog: ref("bridge:syncBacklog"), syncedNodes: ref("bridge:syncedNodes"), overview: ref("bridge:overview"), hub: ref("bridge:hub"), requestPairing: ref("bridge:requestPairing"), revokeDevice: ref("bridge:revokeDevice") },
      bridgeSync: { linkSameFolder: ref("bridgeSync:linkSameFolder"), unlinkSameFolder: ref("bridgeSync:unlinkSameFolder"), resolveDiscovery: ref("bridgeSync:resolveDiscovery") },
      bridgeStructure: { approve: ref("bridgeStructure:approve"), decline: ref("bridgeStructure:decline") },
      catalogGraph: { identity: ref("catalogGraph:identity") },
      identity: { session: ref("identity:session") },
      needsYou: { list: ref("needsYou:list") },
      connections: { list: ref("connections:list") },
      cloudConnections: { activity: ref("cloudConnections:activity"), overview: ref("cloudConnections:overview") },
      syncPolicy: { effective: ref("syncPolicy:effective"), overrideAccount: ref("syncPolicy:overrideAccount"), setFolderNewFiles: ref("syncPolicy:setFolderNewFiles") },
      sourceMounts: { waiting: ref("sourceMounts:waiting"), stoppedWalks: ref("sourceMounts:stoppedWalks") },
      connectionDetails: { retryWalk: ref("connectionDetails:retryWalk") },
      deviceMoves: { current: ref("deviceMoves:current"), start: ref("deviceMoves:start"), report: ref("deviceMoves:report") },
      deviceWorks: { settings: ref("deviceWorks:settings"), counts: ref("deviceWorks:counts"), onThisComputer: ref("deviceWorks:onThisComputer"), movable: ref("deviceWorks:movable"), backupsToRestore: ref("deviceWorks:backupsToRestore"), choose: ref("deviceWorks:choose"), backupUploadUrl: ref("deviceWorks:backupUploadUrl"), recordBackup: ref("deviceWorks:recordBackup"), adoptRestored: ref("deviceWorks:adoptRestored"), deleteBackups: ref("deviceWorks:deleteBackups") },
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/devices" }));
vi.mock("@/app/landing/spectra/prism/live-prism", () => ({ LivePrism: () => null }));
vi.mock("../place-in-menu", () => ({ PlaceInMenu: ({ children }: { children: unknown }) => children }));
vi.mock("../../bridge/use-bridge", () => ({ useBridgeHealth: () => h.local }));
vi.mock("../../bridge/client", async (original) => ({
  ...(await original<typeof import("../../bridge/client")>()),
  unpairBridge: h.unpairBridge,
  bridgeOfficeRecents: h.officeRecents,
  openBridgeOfficeRecent: h.openOffice,
}));
vi.mock("../../settings/preference-store", async () => {
  const { DEFAULT_SPECTRA_PREFERENCES } = await import("../../settings/schema");
  return { useSpectraPreferences: () => ({ preferences: DEFAULT_SPECTRA_PREFERENCES, update: h.updatePreferences }) };
});
vi.mock("../device-actions", () => ({ runLocalDeviceAction: h.runLocalDeviceAction }));
vi.mock("../pairing", async (original) => ({
  ...(await original<typeof import("../pairing")>()),
  devicePairing: () => h.pairing,
}));

import { DevicesPage } from "../devices-page";

function status(overrides: Partial<BridgeStatus> = {}): BridgeStatus {
  return {
    version: "1.4.0",
    protocolVersion: "1.0",
    paired: true,
    cloudConnected: true,
    deviceId: "device-here",
    deviceName: "Pablo's laptop",
    paused: false,
    lastSyncAt: NOW - 60_000,
    mounts: [
      { id: "grant_a", label: "Biology", state: "active", detail: "Up to date", synced: 4, total: 4, doubleSyncRisk: false, friendlyPath: "Documents › Biology", paused: false, lastSyncAt: NOW },
    ],
    officeFiles: [],
    ...overrides,
  } as BridgeStatus;
}

const cloud: CloudOverview = {
  devices: [
    { _id: "device-here", name: "Pablo's laptop", platform: "windows", appVersion: "1.4.0", protocolVersion: "1.0", lastSeenAt: NOW, state: "active" },
    { _id: "device-desk", name: "Desk PC", platform: "windows", appVersion: "1.4.0", protocolVersion: "1.0", lastSeenAt: NOW, state: "active" },
  ],
  mounts: [{ grantId: "grant_a", deviceId: "device-here", rootLabel: "Biology", state: "active", fileCount: 4 }],
};

function bridge(paired: boolean) {
  return {
    online: true,
    reachability: paired ? "connected" : "not-set-up",
    status: paired ? status() : null,
    discovery: { kind: paired ? "running" : "not-running" },
    refresh: vi.fn(async () => {}),
    forgetSession: vi.fn(),
  };
}

/** Everything a folder or the Add button can do is behind its menu. */
async function fromMenu(menu: string, item: RegExp) {
  fireEvent.keyDown(screen.getAllByRole("button", { name: menu })[0]!, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

let pairingStatus: { paired: boolean; sessionToken?: string } = { paired: false };

beforeEach(() => {
  window.localStorage.clear();
  bindAccountStorageScope("fixture-deployment/account-A");
  window.history.replaceState(null, "", "/devices");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  h.cloud = cloud;
  h.backlog = undefined;
  h.local = bridge(true);
  h.officeRecents.mockReset().mockResolvedValue({ files: [], searching: false });
  h.openOffice.mockReset().mockResolvedValue(undefined);
  for (const mock of [h.requestPairing, h.revokeDevice, h.overrideAccount, h.updatePreferences, h.runLocalDeviceAction, h.unpairBridge]) mock.mockReset();
  h.runLocalDeviceAction.mockResolvedValue({ status: "completed", message: "Paused the folder." });
  h.requestPairing.mockResolvedValue({ challenge: "c1", shortCode: "K7Q2", expiresAt: NOW + 120_000 });
  pairingStatus = { paired: false };
  h.pairing = createPairing({
    discover: async () => ({ kind: "running", health: { version: "1.4.0", paired: false, protocolVersion: "1.0" } }) as never,
    offer: async () => {},
    status: async () => pairingStatus,
    persist: () => {},
    enableDiscovery: () => {},
    platform: () => "windows",
    origin: () => "https://spectra.test",
    now: () => Date.now(),
    wait: () => new Promise((resolve) => setTimeout(resolve, 5)),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  h.pairing.cancel();
  cleanup();
  vi.unstubAllGlobals();
});

const SHEET = { mode: "computers" } as const;
const SETTINGS = { mode: "settings" } as const;

describe("Devices page", () => {
  it("continues a Library file-selection request once after this computer connects", async () => {
    window.history.replaceState(null, "", "/devices?connect=1&select=files");
    h.local = bridge(false);
    const view = render(<DevicesPage embed={SHEET} />);
    await waitFor(() => expect(h.requestPairing).toHaveBeenCalled());
    expect(h.runLocalDeviceAction).not.toHaveBeenCalled();
    h.local = bridge(true);
    view.rerender(<DevicesPage embed={SHEET} />);
    await waitFor(() => expect(h.runLocalDeviceAction).toHaveBeenCalledWith({ action: "add_files" }));
    view.rerender(<DevicesPage embed={SHEET} />);
    expect(h.runLocalDeviceAction).toHaveBeenCalledTimes(1);
    expect(window.location.pathname + window.location.search).toBe("/connections/computers");
  });
  it("offers native file selection and uses file-specific removal copy", async () => {
    h.local = { ...bridge(true), status: status({ mounts: [{ ...status().mounts[0], label: "Essay.docx", selectionKind: "file", friendlyPath: "Documents › Essay.docx" }] }) };
    render(<DevicesPage embed={SHEET} />);
    await fromMenu("Add a folder or file", /^Files/);
    await waitFor(() => expect(h.runLocalDeviceAction).toHaveBeenCalledWith({ action: "add_files" }));
    await fromMenu("More for Essay.docx", /^Stop syncing this file/);
    expect(await screen.findByText("Stop syncing this file?")).toBeTruthy();
    expect(screen.getByText(/The file stays on this computer/)).toBeTruthy();
  });
  it("manages this computer in its sheet, with its folder controls", async () => {
    render(<DevicesPage embed={SHEET} />);
    expect(screen.getAllByText("This computer").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pablo's laptop").length).toBeGreaterThan(0);
    // Every computer has its card on Computers.
    expect(screen.getByRole("heading", { name: "Desk PC" })).toBeTruthy();
    await fromMenu("More for Biology", /^Pause syncing/);
    await waitFor(() => expect(h.runLocalDeviceAction).toHaveBeenCalledWith({ action: "pause_folder", grantId: "grant_a" }));
    expect(await screen.findByText("Paused the folder.")).toBeTruthy();
  });

  it("shows what each folder still has to move, each way", () => {
    h.backlog = { files: [
      { grantId: "grant_a", workId: "w1", path: "Notes/Cells.docx", direction: "toComputer" },
      { grantId: "grant_a", workId: "w2", path: "Lab.docx", direction: "toComputer" },
      { grantId: "grant_a", workId: "w3", path: "Essay.docx", direction: "toSpectra" },
      { grantId: "grant_a", workId: "w4", path: "Plan.docx", direction: "conflict" },
    ] };
    render(<DevicesPage embed={SHEET} />);
    const lanes = screen.getByLabelText("Still to sync");
    expect(within(lanes).getByLabelText("2 files on the way to this computer")).toBeTruthy();
    expect(within(lanes).getByLabelText("1 file on the way to Spectra")).toBeTruthy();
    expect(within(lanes).getByLabelText("1 file in both places, open in Spectra to resolve")).toBeTruthy();
  });

  it("keeps the page when the backlog can't be read", () => {
    h.backlog = new Error("Could not find public function for 'bridge:syncBacklog'");
    render(<DevicesPage embed={SHEET} />);
    expect(screen.getByText("Biology", { selector: ".device-folder-name" })).toBeTruthy();
    expect(screen.queryByLabelText("Still to sync")).toBeNull();
  });

  it("shows what synced lately, regular files and OneNote alike, in Activity", () => {
    h.local = { ...bridge(true), status: status({
      syncLog: [
        { at: NOW, folder: "OneNote", kind: "toSpectra", detail: "38 pages up to date", repeats: 0 },
        { at: NOW - 1, folder: "Biology", kind: "fromSpectra", path: "Labs/Results.xlsx", detail: "Saved Spectra's changes", repeats: 0 },
        ...Array.from({ length: 60 }, (_, index) => ({
          at: NOW - index - 2, folder: "OneNote", kind: "fromSpectra" as const,
          detail: `Saved to OneNote: Biology notes ${index + 1}`, repeats: 0,
        })),
      ],
    }) };
    render(<DevicesPage embed={{ mode: "activity" }} />);
    const recent = screen.getByRole("region", { name: "Synced lately" });
    expect(within(recent).getByText("Results.xlsx")).toBeTruthy();
    expect(within(recent).getByText("Biology notes 1")).toBeTruthy();
    expect(within(recent).queryByText("38 pages checked")).toBeNull();
  });

  it("puts open Office files on the desk, knows the synced ones, and opens them by handle", async () => {
    h.officeRecents.mockResolvedValue({ searching: false, files: [
      ...Array.from({ length: 8 }, (_, index) => ({
        app: "excel", name: `Recent ${index}.xlsx`, handle: `recent-${index}`, local: true, open: false,
      })),
      { app: "excel", name: "Results.xlsx", handle: "open-synced", local: true, open: true, grantId: "grant_a", relativePath: "Labs/Results.xlsx" },
      { app: "word", name: "Cloud.docx", handle: "open-cloud", local: false, open: true },
    ] });
    render(<DevicesPage embed={SHEET} />);
    const desk = await screen.findByRole("list", { name: "Opened last" });
    expect(within(desk).getAllByRole("listitem")).toHaveLength(6);
    expect(within(desk).getByRole("link", { name: /Open Results.* in Spectra/ })).toBeTruthy();
    fireEvent.click(within(desk).getByRole("button", { name: "Open Results.xlsx in Excel" }));
    fireEvent.click(within(desk).getByRole("button", { name: "Open Cloud.docx in Word" }));
    await waitFor(() => expect(h.openOffice.mock.calls).toEqual([["open-synced"], ["open-cloud"]]));
    fireEvent.click(screen.getByRole("radio", { name: /Word/ }));
    expect(screen.queryByText("Results")).toBeNull();
  });

  it("asks before it stops using a folder", async () => {
    render(<DevicesPage embed={SHEET} />);
    await fromMenu("More for Biology", /^Stop syncing this folder/);
    expect(h.runLocalDeviceAction).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Stop syncing" }));
    await waitFor(() => expect(h.runLocalDeviceAction).toHaveBeenCalledWith({ action: "remove_folder", grantId: "grant_a" }));
  });

  it("says another computer's folders change on that computer", () => {
    render(<DevicesPage embed={{ mode: "computers", device: "device-desk" }} />);
    expect(screen.getByRole("region", { name: "Files and folders on Desk PC" })).toBeTruthy();
    expect(screen.getByText("Change what syncs in Spectra on that computer.")).toBeTruthy();
    const card = screen.getByRole("heading", { name: "Desk PC" }).closest("[data-device-row]") as HTMLElement;
    expect(within(card).queryByRole("button", { name: "Show logs" })).toBeNull();
  });

  it("connects this computer: the page shows progress, then the row forms", async () => {
    // There is a download only for Windows and Mac; the test may run on Linux.
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
    h.local = bridge(false);
    h.cloud = { devices: [], mounts: [] };
    render(<DevicesPage embed={SHEET} />);
    // A first-time browser leads with the download and an installed-Bridge
    // shortcut. Both start the same web connection flow.
    fireEvent.click(screen.getByRole("button", { name: "I already have it" }));
    expect(await screen.findByText("Connecting this computer.")).toBeTruthy();
    expect(h.requestPairing).toHaveBeenCalledWith({ browserOrigin: "https://spectra.test" });
    pairingStatus = { paired: true, sessionToken: "token" };
    // The shortcut looks again at once before joining, so wait for the join's own refresh.
    await waitFor(() => expect(screen.queryByText("Connecting this computer.")).toBeNull());
    expect(h.local.refresh).toHaveBeenCalled();
  });

  it("starts connecting by itself when Spectra AI or the command bar asks", async () => {
    h.local = bridge(false);
    h.cloud = { devices: [], mounts: [] };
    render(<DevicesPage embed={SHEET} />);
    act(() => h.pairing.want());
    expect(await screen.findByText("Connecting this computer.")).toBeTruthy();
  });

  it("offers Try again on this computer when Bridge is unreachable: it looks again, then reconnects", async () => {
    h.local = { ...bridge(true), reachability: "not-running", status: status({ paired: false }), discovery: { kind: "not-running" } };
    render(<DevicesPage embed={SHEET} />);
    // One on the card that needs it, one on this computer's own row.
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    await waitFor(() => expect(h.local.refresh).toHaveBeenCalled());
    expect(await screen.findByText("Connecting this computer.")).toBeTruthy();
  });

  it("says when a computer like this one reports to Spectra but this browser can't reach its Bridge", async () => {
    const agent = Object.getOwnPropertyDescriptor(window.navigator, "userAgent");
    Object.defineProperty(window.navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", configurable: true });
    try {
      h.local = { ...bridge(false), reachability: "not-running" };
      h.cloud = { devices: [{ ...cloud.devices[1], lastSeenAt: Date.now() }], mounts: [] };
      render(<DevicesPage embed={SHEET} />);
      expect((await screen.findByText(/Desk PC is connected to Spectra\. If that's this computer/)).hasAttribute("data-likely-here")).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(h.local.refresh).toHaveBeenCalled());
    } finally {
      if (agent) Object.defineProperty(window.navigator, "userAgent", agent);
      else delete (window.navigator as { userAgent?: string }).userAgent;
    }
  });

  it("asks before reconnecting a computer whose Bridge was disconnected on purpose", () => {
    h.local = { ...bridge(false), reachability: "running", discovery: { kind: "running", health: { version: "1", paired: false, protocolVersion: "1.0", disconnectedHere: true } } };
    render(<DevicesPage embed={SHEET} />);
    expect(screen.getByText(/This computer was disconnected\. Spectra for desktop is still running here/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect this computer" })).toBeTruthy();
  });

  it("starts connecting from ?connect=1", async () => {
    h.local = bridge(false);
    window.history.replaceState(null, "", "/devices?connect=1");
    render(<DevicesPage embed={SHEET} />);
    expect(await screen.findByText("Connecting this computer.")).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/connections/computers");
  });

  it("removes this device: Spectra forgets it and Bridge unpairs", async () => {
    window.history.replaceState(null, "", "/devices?tab=settings");
    render(<DevicesPage embed={SHEET} />);
    await fromMenu("More for this computer", /^Remove this device/);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === "Remove")!);
    await waitFor(() => expect(h.revokeDevice).toHaveBeenCalledWith({ deviceId: "device-here", removeFiles: false }));
    await waitFor(() => expect(h.local.forgetSession).toHaveBeenCalled());
    expect(h.unpairBridge).toHaveBeenCalled();
  });

  it.each(["revoke", "unpair"] as const)("does not continue an old device removal after switching accounts during %s", async (stage) => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    h.revokeDevice.mockReturnValue(stage === "revoke" ? pending : Promise.resolve());
    h.unpairBridge.mockReturnValue(stage === "unpair" ? pending : Promise.resolve());
    const local = h.local;
    window.history.replaceState(null, "", "/devices?tab=settings");
    const view = render(<DevicesPage embed={SHEET} />);
    await fromMenu("More for this computer", /^Remove this device/);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(stage === "revoke" ? h.revokeDevice : h.unpairBridge).toHaveBeenCalledOnce());
    view.unmount();
    bindAccountStorageScope("fixture-deployment/account-B");
    await act(async () => { finish(); });
    if (stage === "revoke") expect(h.unpairBridge).not.toHaveBeenCalled();
    expect(local.forgetSession).not.toHaveBeenCalled();
    expect(local.refresh).not.toHaveBeenCalled();
  });

  it.each([false, true])("finishes a pending native-write choice only for its original account (changed: %s)", async (changed) => {
    let finish!: () => void;
    h.overrideAccount.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    window.history.replaceState(null, "", "/devices?tab=settings");
    const view = render(<DevicesPage embed={SETTINGS} />);
    fireEvent.click(screen.getByRole("radio", { name: /^Always/ }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Allow writes" }));
    expect(h.overrideAccount).toHaveBeenCalledOnce();
    view.unmount();
    bindAccountStorageScope(changed ? "fixture-deployment/account-B" : "fixture-deployment/account-A");
    await act(async () => { finish(); });
    expect(h.updatePreferences).toHaveBeenCalledTimes(changed ? 0 : 1);
  });

  it("shows native writes for the account, Never by default", () => {
    window.history.replaceState(null, "", "/devices?tab=settings");
    render(<DevicesPage embed={SETTINGS} />);
    expect(screen.getByText("Applies to every device.", { exact: false })).toBeTruthy();
    expect(screen.getByText("Desktop files stay as they are. Changes stay in Spectra.")).toBeTruthy();
  });
});
