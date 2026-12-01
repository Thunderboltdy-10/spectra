"use client";

import { useThisMac } from "./this-mac";
import { openWorkInSide } from "../components/side-open";
import { useNetworkPermission } from "../bridge/network-permission";
import { useDesktop } from "../desktop/desktop";
import { SubscriptionStatus } from "../ai/provider-setup";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { useSyncBacklog } from "./sync-backlog";
import type { BarCommand, CollapseStep } from "@/components/ui/adaptive-bar";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { PanelTabs } from "@/components/ui/side-panel";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { POLICY_PRESETS } from "../../../../shared/sync-policy";
import {
  bridgeDownloadUrl,
  bridgePlatform,
  DEVICES_HREF,
  setBridgeRemovedHere,
  unpairBridge,
  type BridgeFile,
  type BridgeReachability,
} from "../bridge/client";
import { useBridgeHealth } from "../bridge/use-bridge";
import { spectraBus } from "../events";
import { areaChoicePatch } from "../settings/schema/ai-permissions";
import { useSpectraPreferences } from "../settings/preference-store";
import type { LocalDeviceRequest } from "./actions";
import { AddMenu } from "./add-menu";
import { AlreadySyncedNotice } from "./already-synced-notice";
import { runLocalDeviceAction } from "./device-actions";
import { devicesModel, nativeWritesChoice, nativeWritesPlan, timeAgo, type CloudOverview, type DeviceView, type NativeWrites } from "./devices-model";
import { newFilesPolicy } from "./new-files-choice";
import { devicePairing } from "./pairing";
import { reach } from "../onboarding/first-run";
import { accountStorageMatches, accountStorageRevision } from "@/lib/account-storage-scope";
import { buildQueue, folderInks, hubSummary, type HubCloud, type HubPlace, type QueueRun } from "./hub-model";
import { HubContext, isHubTab, type Hub, type HubFocus, type HubTab } from "./hub-context";
import { NotebooksDialog } from "./onenote-notebooks";
import { OverviewSection } from "./sections/overview-section";
import { ActivitySection } from "./sections/activity-section";
import { FilesSection } from "./sections/files-section";
import { OfficeSection } from "./sections/office-section";
import { SettingsSection } from "./sections/settings-section";

const BAR_PLAN: readonly CollapseStep[] = [{ hideLabel: "pause" }, { hideLabel: "sync" }, { toMenu: "pause" }];

/** While something moves (or Activity is open), the Bridge is asked this often; otherwise less. */
const LIVE_POLL_MS = 2_500;
const QUIET_POLL_MS = 10_000;

/** A Convex or Bridge failure as one plain sentence, without its code. */
function failureSentence(error: unknown): string {
  const message = error instanceof Error ? readConvexError(error).message || error.message : String(error ?? "");
  return message.replace(/^[A-Z][A-Z0-9_]+:\s*/, "").trim() || "That didn't work. Try again.";
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

type Confirm =
  | { kind: "remove-device"; device: DeviceView }
  | { kind: "remove-folder"; grantId: string; name: string; selection: "file" | "folder" | "onenote" }
  | { kind: "native-writes"; choice: NativeWrites };

/*
 * Devices, the hub (docs/devices/PLAN.md): the user's computers and what
 * syncs between them and Spectra, in five sections under one header. This
 * shell owns what every section shares: the Bridge on this computer, the
 * cloud's view, the queue, the status line and the confirmations. Connecting
 * starts here (or from the command bar and Spectra AI, which ask this page
 * to), and every action is also an app command.
 */
/** Inside Connections (03) the page keeps its own sections as a second, quieter row of tabs under Connections' tabs. */
export type DevicesEmbed = { title: string; tabs: ReactNode };

export function DevicesPage({ embed }: { embed?: DevicesEmbed } = {}) {
  const local = useBridgeHealth();
  const permission = useNetworkPermission();
  const { isAuthenticated } = useConvexAuth();
  const cloudEnabled = local.online && isAuthenticated;
  const cloud = useQuery(api.bridge.overview, cloudEnabled ? {} : "skip") as CloudOverview | null | undefined;
  const cloudHub = useQuery(api.bridge.hub, cloudEnabled ? {} : "skip") as HubCloud | null | undefined;
  const policy = useQuery(api.syncPolicy.effective, cloudEnabled ? {} : "skip");
  const backlog = useSyncBacklog(cloudEnabled);
  const requestPairing = useMutation(api.bridge.requestPairing);
  const revokeDevice = useMutation(api.bridge.revokeDevice);
  const overridePolicy = useMutation(api.syncPolicy.overrideAccount);
  const resolveDiscovery = useMutation(api.bridgeSync.resolveDiscovery);
  const approveMove = useMutation(api.bridgeStructure.approve);
  const declineMove = useMutation(api.bridgeStructure.decline);
  const linkSameFolder = useMutation(api.bridgeSync.linkSameFolder);
  const syncWorks = useMutation(api.bridge.syncNow);
  const router = useRouter();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const { preferences, update } = useSpectraPreferences();
  const pairing = devicePairing();
  const pairingState = useSyncExternalStore(pairing.subscribe, pairing.get, pairing.get);

  const [tab, setTab] = useState<HubTab>("overview");
  const [focus, setFocus] = useState<HubFocus>({});
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [alreadySynced, setAlreadySynced] = useState<BridgeFile[] | null>(null);
  const [notice, setNotice] = useState<string>();
  // An update's answer is said on the computer's own card, beside its button.
  const [updateMessage, setUpdateMessage] = useState<string>();
  const latestVersion = useLatestBridgeVersion();
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [notebooks, setNotebooks] = useState<{ name?: string } | null>(null);
  const [removeFiles, setRemoveFiles] = useState(false);
  const [justPaired, setJustPaired] = useState(false);
  const [wantTick, setWantTick] = useState(0);
  const connectParam = useRef(false);
  const selectFilesParam = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const thisMac = useThisMac(cloud?.devices, local.reachability === "connected" || local.reachability === "running");
  const model = useMemo(
    () => devicesModel({ local: { reachability: local.reachability, status: local.status }, cloud, now, sealedId: thisMac.id }),
    [cloud, local.reachability, local.status, now, thisMac.id],
  );
  const here = model.thisComputer;
  // Read after mount: the server cannot tell which computer this is.
  const [platform, setPlatform] = useState<ReturnType<typeof bridgePlatform>>("other");
  useEffect(() => setPlatform(bridgePlatform()), []);
  const downloadUrl = bridgeDownloadUrl(platform);
  // Spectra for desktop is the app itself: nothing to download from inside it.
  const desktop = useDesktop();
  const stored = { permissionAskFirst: preferences.ai.permissionAskFirst, permissionReadOff: preferences.ai.permissionReadOff };
  const nativeWrites = nativeWritesChoice(policy?.contentDirection, stored);
  const queue = useMemo(
    () => buildQueue({ model, status: local.status, reachability: local.reachability, backlog, cloud: cloudHub, online, now }),
    [backlog, cloudHub, local.reachability, local.status, model, now, online],
  );
  const inks = useMemo(() => folderInks(model), [model]);
  const places = useMemo(() => new Map<string, HubPlace>((cloudHub?.places ?? []).map((place) => [place.grantId, place])), [cloudHub]);

  const go = useCallback((next: HubTab, nextFocus: HubFocus = {}) => {
    setTab(next);
    setFocus(nextFocus);
    const url = new URL(window.location.href);
    for (const key of ["tab", "folder", "filter", "group"]) url.searchParams.delete(key);
    if (next !== "overview") url.searchParams.set("tab", next);
    if (nextFocus.folder) url.searchParams.set("folder", nextFocus.folder);
    if (nextFocus.filter) url.searchParams.set("filter", nextFocus.filter);
    if (nextFocus.group) url.searchParams.set("group", nextFocus.group);
    window.history.replaceState(window.history.state, "", url);
    const scroll = document.querySelector<HTMLElement>(".devices-scroll");
    if (scroll) scroll.scrollTop = 0;
  }, []);

  const connect = useCallback(() => {
    setNotice(undefined);
    setBridgeRemovedHere(false);
    void pairing.start(requestPairing).then((state) => {
      if (state.phase === "paired") reach("desktop_paired");
    });
  }, [pairing, requestPairing]);

  /** Look again at once (no backoff), then join: Bridge resumes this computer or pairs it afresh. */
  const reconnect = useCallback(() => {
    void local.refresh().finally(connect);
  }, [connect, local]);

  // The command bar, Spectra AI and ?connect=1 ask this page to connect; ?tab= opens a section.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const asked = query.get("tab");
    if (isHubTab(asked)) {
      const filter = query.get("filter");
      setTab(asked);
      setFocus({
        folder: query.get("folder") ?? undefined,
        filter: filter === "needs" || filter === "next" || filter === "now" || filter === "done" ? filter : undefined,
        group: query.get("group") === "workspace" ? "workspace" : undefined,
      });
    }
    if (query.get("connect") === "1") {
      connectParam.current = true;
      selectFilesParam.current = query.get("select") === "files";
      window.history.replaceState(window.history.state, "", DEVICES_HREF);
    }
    return pairing.subscribe(() => setWantTick((tick) => tick + 1));
  }, [pairing]);
  // The tour walks through each section while the page is showing.
  useEffect(() => spectraBus.on("devices.section", ({ section }) => go(section)), [go]);
  useEffect(() => {
    if (!isAuthenticated) return;
    const wanted = pairing.takeWanted() || connectParam.current;
    connectParam.current = false;
    if (wanted) connect();
  }, [connect, isAuthenticated, pairing, wantTick]);

  // Once paired, this computer's row forms where the code was.
  useEffect(() => {
    if (pairingState.phase !== "paired") return;
    setJustPaired(true);
    void local.refresh();
    const settle = window.setTimeout(() => pairing.reset(), 600);
    const fade = window.setTimeout(() => setJustPaired(false), 4_000);
    return () => {
      window.clearTimeout(settle);
      window.clearTimeout(fade);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per pairing
  }, [pairingState.phase]);

  const refresh = local.refresh;
  useEffect(() => spectraBus.on("devices.changed", () => void refresh()), [refresh]);
  useEffect(() => {
    if (!here?.live || !selectFilesParam.current) return;
    selectFilesParam.current = false;
    setBusy("add_files");
    void runLocalDeviceAction({ action: "add_files" }).then((outcome) => {
      setBusy(null);
      setNotice(outcome.message);
      noteAlreadySynced(outcome);
    });
  }, [here?.live]);

  const connecting = pairingState.phase !== "idle" && pairingState.phase !== "paired";
  const summary = hubSummary({ model, queue, online, connecting, timeAgo: (at) => timeAgo(at, now) });

  // Live while anything moves or Activity is open: the Bridge is asked again every few seconds.
  const lively = tab === "activity" || queue.now.length > 0 || Boolean(here?.folders.some((folder) => folder.tone === "busy"));
  useEffect(() => {
    if (!here?.live) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, lively ? LIVE_POLL_MS : QUIET_POLL_MS);
    return () => window.clearInterval(timer);
  }, [here?.live, lively, refresh]);
  // The clock keeps up too, so "just now" stays true.
  useEffect(() => {
    if (!lively) return;
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, [lively]);

  async function act(request: LocalDeviceRequest): Promise<boolean> {
    if (request.action === "remove_folder" && request.grantId) {
      const folder = here?.folders.find((entry) => entry.id === request.grantId);
      setConfirm({ kind: "remove-folder", grantId: request.grantId, name: (folder?.kind === "onenote" ? folder.name : folder?.path) ?? "this selection", selection: folder?.kind ?? "folder" });
      return false;
    }
    setBusy(request.grantId ? `${request.action}:${request.grantId}` : request.action);
    const outcome = await runLocalDeviceAction(request);
    setBusy(null);
    if (request.action === "update") setUpdateMessage(outcome.message);
    else setNotice(outcome.message);
    if (request.action === "add_files") noteAlreadySynced(outcome);
    return outcome.status !== "failed";
  }

  /** Every folder on this computer, looked through again at once, and all that waits to be sent. */
  async function syncNow() {
    if (!here?.live) return;
    const folders = here.folders.filter((folder) => folder.actionable && !folder.paused);
    if (!folders.length) return;
    setBusy("sync_now");
    void syncWorks({}).catch(() => undefined);
    const outcomes = await Promise.all(folders.map((folder) => runLocalDeviceAction({ action: "retry_folder", grantId: folder.id })));
    setBusy(null);
    const failed = outcomes.find((outcome) => outcome.status === "failed");
    setNotice(failed ? failed.message : folders.length === 1 ? `Looking through ${folders[0]!.name} again.` : `Looking through ${folders.length} folders again.`);
    void refresh();
  }

  async function run(action: QueueRun): Promise<boolean> {
    try {
      if (action.kind === "device") return await act(action.request);
      if (action.kind === "open") {
        // A file opens beside the page it was pressed on.
        const workId = new URLSearchParams(action.href.split("?")[1]).get("artifactId");
        if (workId && openWorkInSide(workId)) return true;
        router.push(action.href);
        return true;
      }
      if (action.kind === "reconnect") {
        reconnect();
        return true;
      }
      if (action.kind === "sync") {
        await syncWorks({ workId: action.workId as Id<"spectraArtifacts"> });
        if (action.grantId) void runLocalDeviceAction({ action: "retry_folder", grantId: action.grantId });
        setNotice("Syncing it now.");
        return true;
      }
      if (action.kind === "discovery") {
        await resolveDiscovery({ requestIds: action.requestIds as Id<"syncDiscoveryRequests">[], action: action.approve ? "approve" : "ignore" });
        setNotice(action.approve ? "Bringing them into Spectra." : "Left out. They stay on the computer.");
        return true;
      }
      if (action.kind === "move") {
        if (action.approve) await approveMove({ requestId: action.requestId as Id<"bridgeFsRequests"> });
        else await declineMove({ requestId: action.requestId as Id<"bridgeFsRequests"> });
        setNotice(action.approve ? "Doing the same on the computer." : "The computer stays as it is.");
        return true;
      }
      await linkSameFolder({ mountId: action.mountId as Id<"bridgeMounts">, twinMountId: action.twinMountId as Id<"bridgeMounts"> });
      setNotice("Treated as one folder. Its files come into Spectra once.");
      return true;
    } catch (error) {
      setNotice(failureSentence(error));
      return false;
    }
  }

  function noteAlreadySynced(outcome: { data?: unknown }) {
    const existing = (outcome.data as { existing?: BridgeFile[] } | undefined)?.existing ?? [];
    setAlreadySynced(existing.length ? existing : null);
  }

  function chooseNativeWrites(choice: NativeWrites) {
    if (choice === nativeWrites) return;
    if (nativeWrites === "never") setConfirm({ kind: "native-writes", choice });
    else void applyNativeWrites(choice);
  }

  async function applyNativeWrites(choice: NativeWrites) {
    const revision = accountStorageRevision();
    if (!accountStorageMatches(revision)) return;
    const plan = nativeWritesPlan(choice, policy?.contentDirection);
    try {
      if (plan.preset)
        await overridePolicy({
          values: { ...POLICY_PRESETS[plan.preset], ...(policy ? { discovery: policy.discovery, structure: policy.structure, includeGlobs: policy.includeGlobs, excludeGlobs: policy.excludeGlobs } : {}) },
          idempotencyKey: `devices:native-writes:${choice}:${Date.now()}`,
        });
      if (!accountStorageMatches(revision)) return;
      if (plan.permission) update("ai", areaChoicePatch(stored, "desktop", plan.permission));
      setNotice(choice === "never" ? "Desktop files stay as they are." : choice === "ask" ? "Spectra AI asks before changing your desktop files." : "Spectra saves changes to your desktop files.");
    } catch (error) {
      if (accountStorageMatches(revision)) setNotice(failureSentence(error));
    }
  }

  // With no choice made, Bridge brings new files in by itself (the default policy does not gate them).
  const newFilesOn = !policy || policy.source?.kind === "default" || policy.discovery === "auto";

  async function chooseNewFiles(on: boolean) {
    if (!policy) return;
    const revision = accountStorageRevision();
    try {
      await overridePolicy({
        values: newFilesPolicy(policy, on),
        idempotencyKey: `devices:new-files:${on}:${Date.now()}`,
      });
      if (accountStorageMatches(revision))
        setNotice(on ? "New files come into Spectra automatically." : "New files wait for you to bring them in.");
    } catch (error) {
      if (accountStorageMatches(revision)) setNotice(failureSentence(error));
    }
  }

  async function confirmAction() {
    if (!confirm) return;
    const revision = accountStorageRevision();
    if (!accountStorageMatches(revision)) return;
    setConfirming(true);
    try {
      if (confirm.kind === "native-writes") await applyNativeWrites(confirm.choice);
      else if (confirm.kind === "remove-folder") {
        setBusy(`remove_folder:${confirm.grantId}`);
        const outcome = await runLocalDeviceAction({ action: "remove_folder", grantId: confirm.grantId });
        if (!accountStorageMatches(revision)) return;
        setNotice(outcome.message);
      } else if (confirm.device.id) {
        try {
          await revokeDevice({ deviceId: confirm.device.id as Id<"bridgeDevices">, removeFiles });
        } catch (error) {
          // Already gone from Spectra (removed elsewhere, or replaced by a new pairing): finish the job here.
          if (!/BRIDGE_DEVICE_INVALID/.test(String(error))) throw error;
        }
        if (!accountStorageMatches(revision)) return;
        if (confirm.device.isThisComputer && !confirm.device.sealed) {
          setBridgeRemovedHere(true);
          await unpairBridge();
          if (!accountStorageMatches(revision)) return;
          local.forgetSession();
          void local.refresh();
        }
        setNotice(
          removeFiles
            ? `Removed ${confirm.device.name}. Its files are in Spectra's Trash and still on the computer.`
            : `Removed ${confirm.device.name}. Its files stay in Spectra and on the computer.`,
        );
      }
    } catch (error) {
      if (accountStorageMatches(revision))
        setNotice(
          confirm.kind === "remove-device"
            ? local.online
              ? `Couldn't remove ${confirm.device.isThisComputer ? "this computer" : confirm.device.name}. Try again in a moment.`
              : "You're offline. Connect to the internet, then remove it again."
            : failureSentence(error),
        );
    } finally {
      if (accountStorageMatches(revision)) {
        setBusy(null);
        setConfirming(false);
        setRemoveFiles(false);
        setConfirm(null);
      }
    }
  }

  const commands: BarCommand[] = [
    ...(here?.live
      ? [
          {
            id: "add",
            command: "devices.add_folder",
            icon: "add",
            label: "Add",
            pinned: true,
            render: () => (
              <AddMenu align="end">
                <Button variant="primary" size="sm" disabled={busy === "add_folder" || busy === "add_files"}>
                  <Icon name="add" size={16} />
                  Add
                </Button>
              </AddMenu>
            ),
          },
          {
            id: "sync",
            icon: "syncing",
            label: "Sync now",
            disabled: busy === "sync_now" || here.paused || !here.folders.length,
            onSelect: () => void syncNow(),
          },
          {
            id: "pause",
            icon: here.paused ? "play" : "pause",
            label: here.paused ? "Resume syncing" : "Pause syncing",
            active: here.paused,
            onSelect: () => void act({ action: here.paused ? "resume_syncing" : "pause_syncing" }),
          },
        ] satisfies BarCommand[]
      : []),
    // Connecting for the first time is the page's own call to action; the bar offers it again only to reconnect.
    ...(here && !here.live && !here.sealed && !connecting
      ? [
          {
            id: "connect",
            command: "devices.pair",
            icon: "devices",
            label: "Reconnect this computer",
            pinned: true,
            render: () => (
              <Button variant="primary" size="sm" disabled={!isAuthenticated} onClick={reconnect}>
                Reconnect this computer
              </Button>
            ),
          },
        ] satisfies BarCommand[]
      : []),
  ];

  const hub: Hub = {
    local,
    model,
    here,
    now,
    busy,
    queue,
    summary,
    cloud: cloudHub,
    backlog,
    inks,
    places,
    online,
    isAuthenticated,
    platform,
    downloadUrl,
    desktop: Boolean(desktop),
    pairing: pairingState,
    connecting,
    justPaired,
    latestVersion,
    updateMessage,
    closeUpdateMessage: () => setUpdateMessage(undefined),
    focus,
    act,
    run,
    go,
    connect,
    cancelPairing: () => pairing.cancel(),
    reconnect,
    sealed: thisMac.sealed,
    chooseThisMac: thisMac.choose,
    notify: setNotice,
    removeDevice: (device) => setConfirm({ kind: "remove-device", device }),
    openNotebooks: (name) => setNotebooks({ name }),
  };
  const moving = queue.now.length > 0;
  const tabs = [
    { id: "overview", label: embed ? "Computers" : "Overview", icon: (embed ? "computer" : "home") as IconName },
    { id: "activity", label: "Activity", icon: "syncing" as const, count: queue.needs.length || undefined, busy: moving, alert: queue.needs.length > 0 },
    { id: "files", label: "Files", icon: "folder" as const },
    { id: "office", label: "Office", icon: "document" as const },
    { id: "settings", label: "Settings", icon: "settings" as const },
  ];

  return (
    <HubContext.Provider value={hub}>
      <div className="spectra-wave-y relative isolate flex h-full min-h-0 flex-1" data-spectra-app-surface="true" data-devices-page>
        <div className="devices-scroll min-w-0 flex-1 overflow-y-auto">
          <PageBody className="hub-body">
            <PageHeader title={embed?.title ?? "Devices"} lifeKey={embed?.title} commands={commands} plan={BAR_PLAN} barLabel={embed ? "Computers commands" : "Devices commands"} accessory={<SubscriptionStatus />} description={tab === "overview" ? undefined : summary.sentence} />
            {embed?.tabs}
            <PanelTabs label={embed ? "Computers sections" : "Devices sections"} tabs={tabs} value={tab} onChange={(id) => go(id as HubTab)} className={embed ? "hub-tabs hub-tabs--inner" : "hub-tabs"} />
            <p role="status" aria-live="polite" className="hub-notice">
              {notice}
            </p>
            {alreadySynced ? (
              <div className="mb-4">
                <AlreadySyncedNotice files={alreadySynced} onDismiss={() => setAlreadySynced(null)} />
              </div>
            ) : null}
            <div className="hub-section" key={tab} data-hub-section={tab} data-spectra-section={tab}>
              {tab === "overview" ? <OverviewSection permission={permission} bridgeMissing={bridgeMissing(local.reachability)} /> : null}
              {tab === "activity" ? <ActivitySection /> : null}
              {tab === "files" ? <FilesSection /> : null}
              {tab === "office" ? <OfficeSection /> : null}
              {tab === "settings" ? (
                <SettingsSection
                  nativeWrites={nativeWrites}
                  policyReady={Boolean(policy)}
                  onNativeWrites={chooseNativeWrites}
                  newFilesOn={newFilesOn}
                  onNewFiles={(on) => void chooseNewFiles(on)}
                />
              ) : null}
            </div>
          </PageBody>
        </div>

        <NotebooksDialog open={notebooks !== null} name={notebooks?.name} onClose={() => setNotebooks(null)} />

        <ConfirmDialog
          open={confirm !== null}
          pending={confirming}
          destructive={confirm?.kind !== "native-writes"}
          title={
            confirm?.kind === "native-writes"
              ? "Let Spectra write to desktop files?"
              : confirm?.kind === "remove-folder"
                ? `Stop using this ${confirm.selection === "onenote" ? "notebook" : confirm.selection} in Spectra?`
                : confirm?.device.isThisComputer
                  ? "Remove this device?"
                  : `Remove ${confirm?.device.name ?? "this device"}?`
          }
          detail={
            confirm?.kind === "native-writes"
              ? confirm.choice === "always"
                ? "Spectra saves your changes back to the files on your computers. This applies to every device."
                : "Spectra may save changes back to the files on your computers, and Spectra AI asks first. This applies to every device."
              : confirm?.kind === "remove-folder"
                ? `${confirm.name} stops syncing. ${confirm.selection === "file" ? "The file stays on this computer." : confirm.selection === "onenote" ? "It stays in OneNote." : "Its files stay on this computer."}`
                : (
                  <span className="flex flex-col gap-3">
                    <span>It stops syncing. Files stay on the computer, and you can connect it again later.</span>
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-primary)]">
                      <input type="checkbox" checked={removeFiles} onChange={(event) => setRemoveFiles(event.target.checked)} />
                      Also move its files in Spectra to the Trash
                    </label>
                  </span>
                )
          }
          confirmLabel={confirm?.kind === "native-writes" ? "Allow writes" : confirm?.kind === "remove-folder" ? "Stop using it" : "Remove"}
          onCancel={() => {
            setRemoveFiles(false);
            setConfirm(null);
          }}
          onConfirm={() => void confirmAction()}
        />
      </div>
    </HubContext.Provider>
  );
}

/** Bridge is not on this computer (or not started): the page leads with the download. */
export function bridgeMissing(reachability: BridgeReachability) {
  return reachability === "not-running" || reachability === "not-set-up";
}

/** The newest published Bridge version, or null while unknown. */
function useLatestBridgeVersion() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetch("/desktop/latest")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { version?: string | null } | null) => {
        if (live && typeof body?.version === "string") setVersion(body.version);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return version;
}
