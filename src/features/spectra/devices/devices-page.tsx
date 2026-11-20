"use client";

import { NETWORK_PERMISSION_FIX, useNetworkPermission } from "../bridge/network-permission";
import { BridgeInstallSteps, IntelMacLink } from "./bridge-install-steps";
import { useDesktop } from "../desktop/desktop";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { useSyncBacklog } from "./sync-backlog";
import type { BarCommand, CollapseStep } from "@/components/ui/adaptive-bar";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { POLICY_PRESETS } from "../../../../shared/sync-policy";
import {
  bridgeDownloadUrl,
  bridgePlatform,
  bridgeReachabilityCopy,
  bridgeRemovedHere,
  DEVICES_HREF,
  setBridgeRemovedHere,
  unpairBridge,
  type BridgeFile,
  type BridgeReachability,
} from "../bridge/client";
import { Icon } from "@/components/icons";
import { useBridgeHealth } from "../bridge/use-bridge";
import { spectraBus } from "../events";
import { permissionChoicePatch } from "../settings/schema/ai-permissions";
import { useSpectraPreferences } from "../settings/preference-store";
import type { LocalDeviceRequest } from "./actions";
import { AlreadySyncedNotice } from "./already-synced-notice";
import { DeviceCard } from "./device-card";
import { runLocalDeviceAction } from "./device-actions";
import { devicesModel, nativeWritesChoice, nativeWritesPlan, type CloudOverview, type DeviceView, type NativeWrites } from "./devices-model";
import { NativeWritesChoice } from "./native-writes-choice";
import { NewFilesChoice, newFilesPolicy } from "./new-files-choice";
import { WorkHomeChoice } from "./work-home-choice";
import { SubscriptionSetup } from "../ai/provider-setup";
import { PairingPanel, THIS_COMPUTER_LIFE_KEY } from "./pairing-panel";
import { devicePairing } from "./pairing";
import { firstTipMoment } from "../onboarding/first-tips";
import { accountStorageMatches, accountStorageRevision } from "@/lib/account-storage-scope";

const BAR_PLAN: readonly CollapseStep[] = [{ hideLabel: "pause" }, { toMenu: "pause" }, { hideLabel: "add" }, { hideLabel: "add-files" }];

/** A Convex or Bridge failure as one plain sentence, without its code. */
function failureSentence(error: unknown): string {
  const message = error instanceof Error ? readConvexError(error).message || error.message : String(error ?? "");
  return message.replace(/^[A-Z][A-Z0-9_]+:\s*/, "").trim() || "That didn't work. Try again.";
}

type Confirm =
  | { kind: "remove-device"; device: DeviceView }
  | { kind: "remove-folder"; grantId: string; name: string; selection: "file" | "folder" | "onenote" }
  | { kind: "native-writes"; choice: NativeWrites };

/*
 * Devices: the user's computers connected through Bridge, in one
 * list led by the one they are on. Here they connect a computer and see and
 * set what is bridged; using those files happens in the Library. Connecting
 * starts here (or from the command bar and Spectra AI, which ask this page
 * to), and every action is also an app command.
 */
export function DevicesPage() {
  const local = useBridgeHealth();
  const permission = useNetworkPermission();
  const { isAuthenticated } = useConvexAuth();
  const cloudEnabled = local.online && isAuthenticated;
  const cloud = useQuery(api.bridge.overview, cloudEnabled ? {} : "skip") as CloudOverview | null | undefined;
  const policy = useQuery(api.syncPolicy.effective, cloudEnabled ? {} : "skip");
  const backlog = useSyncBacklog(cloudEnabled);
  const requestPairing = useMutation(api.bridge.requestPairing);
  const revokeDevice = useMutation(api.bridge.revokeDevice);
  const overridePolicy = useMutation(api.syncPolicy.overrideAccount);
  const { preferences, update } = useSpectraPreferences();
  const pairing = devicePairing();
  const pairingState = useSyncExternalStore(pairing.subscribe, pairing.get, pairing.get);

  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [alreadySynced, setAlreadySynced] = useState<BridgeFile[] | null>(null);
  const [notice, setNotice] = useState<string>();
  // An update's answer is said on the computer's own card, beside its button.
  const [updateMessage, setUpdateMessage] = useState<string>();
  const latestVersion = useLatestBridgeVersion();
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removeFiles, setRemoveFiles] = useState(false);
  const [justPaired, setJustPaired] = useState(false);
  const [wantTick, setWantTick] = useState(0);
  const connectParam = useRef(false);
  const selectFilesParam = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const model = useMemo(
    () => devicesModel({ local: { reachability: local.reachability, status: local.status }, cloud, now }),
    [cloud, local.reachability, local.status, now],
  );
  const here = model.thisComputer;
  // Read after mount: the server cannot tell which computer this is.
  const [platform, setPlatform] = useState<ReturnType<typeof bridgePlatform>>("other");
  useEffect(() => setPlatform(bridgePlatform()), []);
  const downloadUrl = bridgeDownloadUrl(platform);
  // Spectra for desktop is the app itself: nothing to download from inside it.
  const desktop = useDesktop();
  const stored = {
    permissionFullControl: preferences.ai.permissionFullControl,
    permissionAllow: preferences.ai.permissionAllow,
    permissionDeny: preferences.ai.permissionDeny,
  };
  const nativeWrites = nativeWritesChoice(policy?.contentDirection, stored);

  const connect = useCallback(() => {
    setNotice(undefined);
    setBridgeRemovedHere(false);
    void pairing.start(requestPairing).then((state) => {
      if (state.phase === "paired") firstTipMoment("bridge");
    });
  }, [pairing, requestPairing]);

  /** Look again at once (no backoff), then join: Bridge resumes this computer or pairs it afresh. */
  const reconnect = useCallback(() => {
    void local.refresh().finally(connect);
  }, [connect, local]);

  // The command bar, Spectra AI and ?connect=1 ask this page to connect.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("connect") === "1") {
      connectParam.current = true;
      selectFilesParam.current = new URLSearchParams(window.location.search).get("select") === "files";
      window.history.replaceState(window.history.state, "", DEVICES_HREF);
    }
    return pairing.subscribe(() => setWantTick((tick) => tick + 1));
  }, [pairing]);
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

  async function act(request: LocalDeviceRequest) {
    if (request.action === "remove_folder" && request.grantId) {
      const folder = here?.folders.find((entry) => entry.id === request.grantId);
      setConfirm({ kind: "remove-folder", grantId: request.grantId, name: folder?.path ?? "this selection", selection: folder?.kind ?? "folder" });
      return;
    }
    setBusy(request.grantId ? `${request.action}:${request.grantId}` : request.action);
    const outcome = await runLocalDeviceAction(request);
    setBusy(null);
    if (request.action === "update") setUpdateMessage(outcome.message);
    else setNotice(outcome.message);
    if (request.action === "add_files") noteAlreadySynced(outcome);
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
          // A preset carries its own discovery and structure; the new-files choice is kept.
          values: { ...POLICY_PRESETS[plan.preset], ...(policy ? { discovery: policy.discovery, structure: policy.structure } : {}) },
          idempotencyKey: `devices:native-writes:${choice}:${Date.now()}`,
        });
      if (!accountStorageMatches(revision)) return;
      if (plan.permission) update("ai", permissionChoicePatch(stored, "bridge_files", plan.permission));
      setNotice(choice === "never" ? "Desktop files stay as they are." : choice === "ask" ? "Spectra AI asks before it changes a desktop file." : "Spectra saves changes to your desktop files.");
    } catch (error) {
      if (accountStorageMatches(revision)) setNotice(failureSentence(error));
    }
  }

  // With no choice made, Bridge brings new files in by itself (the default policy does not gate them).
  const newFilesBothWays = policy?.source?.kind === "default" || (policy?.discovery === "auto" && policy?.structure === "mirror-both");

  async function chooseNewFiles(on: boolean) {
    if (!policy) return;
    const revision = accountStorageRevision();
    try {
      await overridePolicy({
        values: newFilesPolicy(policy, on),
        idempotencyKey: `devices:new-files:${on}:${Date.now()}`,
      });
      if (accountStorageMatches(revision))
        setNotice(on ? "New files and folders now sync both ways." : "New files wait for you to bring them in.");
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
        if (confirm.device.isThisComputer) {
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

  const connecting = pairingState.phase !== "idle" && pairingState.phase !== "paired";
  // Bridge reports to Spectra from a computer like this one, yet this browser
  // can't reach any Bridge: most likely this computer, blocked from the browser.
  const likelyHere =
    !here && platform !== "other" && bridgeMissing(local.reachability)
      ? model.others.find((device) => device.online && device.platformLabel === (platform === "macos" ? "Mac" : "Windows"))
      : undefined;
  const likelyHereHint = likelyHere ? (
    <p className="device-problem-hint" data-likely-here>
      {likelyHere.name} is connected to Spectra. If that&apos;s this computer, this browser can&apos;t reach its Bridge:{" "}
      {permission === "denied" ? NETWORK_PERMISSION_FIX : "allow Spectra to reach apps on this device when the browser asks, then try again."}
    </p>
  ) : null;
  // Read on each render: removing and pairing again both change it.
  const removedHere = bridgeRemovedHere();
  const selecting = busy === "add_folder" || busy === "add_files";
  const commands: BarCommand[] = [
    ...(here?.live
      ? [
          { id: "add", icon: "add", label: "Add folder", disabled: selecting, onSelect: () => void act({ action: "add_folder" }) },
          { id: "add-files", icon: "document", label: "Add files", disabled: selecting, onSelect: () => void act({ action: "add_files" }) },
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
    ...(here && !here.live && !connecting
      ? [
          {
            id: "connect",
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

  const deviceCard = (device: DeviceView) => (
    <DeviceCard
      key={device.id ?? "this-computer"}
      device={device}
      now={now}
      busy={busy}
      fresh={device.isThisComputer && justPaired}
      lifeKey={device.isThisComputer ? THIS_COMPUTER_LIFE_KEY : `device:${device.id}`}
      onAction={(request) => void act(request)}
      onRemove={() => setConfirm({ kind: "remove-device", device })}
      onReconnect={device.isThisComputer && !connecting && isAuthenticated ? reconnect : undefined}
      downloadUrl={local.reachability === "not-running" || device.updateRequired || updateMessage ? downloadUrl : null}
      backlog={backlog}
      latestVersion={latestVersion}
      updateMessage={device.isThisComputer ? updateMessage : undefined}
    />
  );

  return (
    <div className="spectra-wave-y relative isolate flex h-full min-h-0 flex-1" data-spectra-app-surface="true" data-devices-page>
      <div className="devices-scroll min-w-0 flex-1 overflow-y-auto">
        <PageBody>
          <PageHeader
            title="Devices"
            commands={commands}
            plan={BAR_PLAN}
            barLabel="Devices commands"
            description="Use files from your computers in Spectra. Choose individual files or whole folders to keep in sync."
          />
          <p role="status" aria-live="polite" className="mb-4 mt-3 min-h-5 text-caption text-[var(--text-secondary)]">
            {notice}
          </p>

          <div className="devices-columns">
            {/* One list of the user's computers: the one they are on leads, marked as such. */}
            <section aria-labelledby="devices-list" className="min-w-0 space-y-4">
              <h2 id="devices-list" className="device-section-heading">
                Your computers
              </h2>
              {alreadySynced ? <AlreadySyncedNotice files={alreadySynced} onDismiss={() => setAlreadySynced(null)} /> : null}
              {permission === "denied" && local.reachability !== "connected" ? (
                <div className="device-problem" role="alert">
                  <p className="device-problem-title">Your browser is blocking Spectra from reaching Spectra for desktop</p>
                  <p>
                    Spectra talks to Bridge on this computer, and the browser was told not to allow that. {NETWORK_PERMISSION_FIX}
                  </p>
                </div>
              ) : permission === "prompt" && bridgeMissing(local.reachability) && !here ? (
                <p className="device-problem-hint">
                  Once Bridge is open, your browser asks to let Spectra reach apps on this device. Choose Allow.
                </p>
              ) : null}
              <PairingPanel state={pairingState} onCancel={() => pairing.cancel()} onRetry={connect} />
              {here ? (
                deviceCard(here)
              ) : !connecting && isAuthenticated && bridgeMissing(local.reachability) && downloadUrl && !desktop ? (
                // No Bridge here yet: the download is the first step. Pressing it
                // also starts connecting, which carries on once Bridge opens.
                <div className="device-connect" data-step="download">
                  <p className="text-ui font-medium text-[var(--text-primary)]">Get Spectra for desktop</p>
                  <p className="max-w-xl text-ui leading-6 text-[var(--text-secondary)]">
                    Install Spectra for desktop to sync local files: Bridge, inside it, keeps the files and folders you choose on this computer in step with Spectra. Download it, then:
                  </p>
                  {likelyHereHint}
                  <BridgeInstallSteps platform={platform} />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant={likelyHere ? "ghost" : "primary"} size="sm">
                      <a href={downloadUrl} rel="noopener" onClick={connect}>
                        <Icon name="download" size={16} />
                        Download for {platform === "macos" ? "Mac" : "Windows"}
                      </a>
                    </Button>
                    <Button variant={likelyHere ? "primary" : "ghost"} size="sm" onClick={reconnect}>
                      {likelyHere ? "Try again" : "I already have it"}
                    </Button>
                    <IntelMacLink href={downloadUrl} platform={platform} />
                  </div>
                </div>
              ) : !connecting ? (
                <div className="device-connect">
                  <p className="max-w-xl text-ui leading-6 text-[var(--text-secondary)]">
                    {isAuthenticated && local.discovery.kind === "running" && local.discovery.health.disconnectedHere
                      ? "This computer was disconnected. Spectra for desktop is still running here; connect it again to use its files."
                      : isAuthenticated && removedHere && local.discovery.kind === "running"
                      ? "You removed this computer. Spectra for desktop is still running here; connect it again to use its files."
                      : isAuthenticated
                      ? // Pairing is per browser: Bridge can be running, even paired, while this browser isn't connected to it.
                        bridgeReachabilityCopy(local.reachability).detail
                      : "Sign in to connect this computer."}
                  </p>
                  <Button variant="primary" size="sm" disabled={!isAuthenticated} onClick={connect}>
                    {removedHere ? "Pair again" : "Connect this computer"}
                  </Button>
                </div>
              ) : null}
              {model.others.map(deviceCard)}
              {!here && !model.others.length && cloud === undefined && cloudEnabled ? (
                <p className="text-caption text-[var(--text-secondary)]">Loading your computers.</p>
              ) : null}
            </section>

            <aside aria-label="For every device" className="min-w-0 space-y-4">
              <SubscriptionSetup />
              <WorkHomeChoice />
              <NativeWritesChoice value={nativeWrites} disabled={!policy} onChange={chooseNativeWrites} />
              <NewFilesChoice on={newFilesBothWays} disabled={!policy} onChange={(on) => void chooseNewFiles(on)} />
            </aside>
          </div>
        </PageBody>
      </div>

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
  );
}

/** Bridge is not on this computer (or not started): the page leads with the download. */
function bridgeMissing(reachability: BridgeReachability) {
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
