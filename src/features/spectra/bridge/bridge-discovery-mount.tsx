"use client";

import { useEffect, useRef, useState } from "react";
import { accountStorageMatches, accountStorageRevision } from "@/lib/account-storage-scope";
import { useConvex, useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { useSession } from "@/features/spectra/data/use-session";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { RELAY_REACHED_EVENT, relayReachedRecently } from "./device-relay";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { backUpNow, backupIsDue, handOverEdits, mergeHandOvers, type BackupServer } from "./device-backup";
import { onPlan, readModelSettings } from "../../../../shared/models";
import { WorkHomeQuestion } from "./work-home-question";
import { bringAwaitingWorks, deviceStoreSummary, publishDeviceState, retryPendingRemovals, useDeviceState } from "./device-works";
import { recheckAgentRuntime, useAgentRuntime } from "../ai/use-agent-runtime";
import { rejoinBridge } from "../devices/pairing";
import { setPickWithinFolders } from "../devices/device-actions";
import { publishBridgeAvailability } from "./availability";
import { publishBridgeEntryIssue, publishDesktopUpdate, type BridgeIssue } from "./bridge-issues";
import { sealedBrowser } from "../devices/this-mac";
import { useSpectraPreferences } from "../settings/preference-store";
import { useSetupScene } from "../onboarding/setup-scene";
import { desktopSetupBegun, offerDesktopSetup, useSetupDue } from "../onboarding/setup-state";
import { useBridgeHealth } from "./use-bridge";
import { NewWorksToDisk } from "./new-works-to-disk";
import { SharedOnline } from "./shared-online";
import { WorkMoves } from "./work-moves";
import {
  BRIDGE_DISCOVERY_STORAGE_KEY,
  BRIDGE_SESSION_STORAGE_KEY,
  bridgeDiscoveryEnabled,
  bridgePlatform,
  bridgeRemovedHere,
  enableBridgeDiscovery,
  restartForUpdate,
  setBridgeAgentHub,
} from "./client";
import { useDesktop } from "../desktop/desktop";
import { setupJustEnded } from "../onboarding/setup-state";

/*
 * Signed-in accounts can discover an installed Bridge before their first
 * pairing, including in a fresh local deployment with no device rows yet.
 * Public health discovery grants no access to files or device credentials.
 */
export function BridgeDiscoveryMount() {
  const { isAuthenticated } = useConvexAuth();
  useEffect(() => {
    // A fresh account/deployment has no device row yet, but Bridge may already
    // be installed beside this browser. Discovery does not pair or grant files.
    if (!isAuthenticated || bridgeDiscoveryEnabled()) return;
    enableBridgeDiscovery();
    // The flag is written in this tab; the storage event only reaches the others.
    window.dispatchEvent(new StorageEvent("storage", { key: BRIDGE_DISCOVERY_STORAGE_KEY }));
  }, [isAuthenticated]);
  return null;
}

/** A backup waits for the app to settle, and looks again each hour after that. */
const BACKUP_SETTLE_MS = 45_000;
const BACKUP_CHECK_MS = 60 * 60_000;

const OFFER_KEY = "spectra:bridge-connect-offered";
/** How long the app has to join by itself before the page offers to connect it. */
const CONNECT_OFFER_MS = 8_000;
const OFFER_EVERY_MS = 7 * 24 * 60 * 60_000;

function offeredRecently() {
  try {
    const at = Number(window.localStorage.getItem(OFFER_KEY));
    if (at && Date.now() - at < OFFER_EVERY_MS) return true;
    window.localStorage.setItem(OFFER_KEY, String(Date.now()));
    return false;
  } catch {
    return true;
  }
}

const AWAITING_LEFT_MS = 5 * 60_000;

const WORK_HOME_ASKED_KEY = "spectra:work-home-asked";

function askedWhereWorkLives() {
  try {
    if (window.localStorage.getItem(WORK_HOME_ASKED_KEY)) return true;
    window.localStorage.setItem(WORK_HOME_ASKED_KEY, "1");
    return false;
  } catch {
    return true;
  }
}

/*
 * Bridge keeps files and live work on this computer, so it should always be
 * there. Each time Spectra opens on a computer where it is missing or stopped,
 * it says so once, with the way to fix it. Phones and tablets never hear it.
 */
let entryPromptShown = false;
/** The update already offered in this page, so a reconnect does not offer it again. */
let updateOffered: string | null = null;

// One attempt per account/foreground activation, never competing in background.
let rejoinAttempted = false;
let rejoinInFlight = false;
let rejoinRevision: string | undefined;

/*
 * Keeps this browser and Bridge joined from the moment the app opens, on every
 * page. The signed-in foreground account supplies its own authenticated web
 * challenge, including on a fresh installation or after switching accounts.
 */
export function BridgeConnection() {
  const revision = accountStorageRevision();
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated } = useConvexAuth();
  const requestPairing = useMutation(api.bridge.requestPairing);
  const pickWithinFolders = useMutation(api.bridgeSync.pickWithinFolders);
  useEffect(() => {
    if (!isAuthenticated) return;
    setPickWithinFolders((items) => pickWithinFolders({ items }));
    return () => setPickWithinFolders(null);
  }, [isAuthenticated, pickWithinFolders]);
  const { discovery, status, checked, refresh } = useBridgeHealth();
  const { preferences, hydrated, accountReady, update } = useSpectraPreferences();
  // Setup has its own desktop screens, for a new account and for the desktop app alone, so nothing about the Bridge is offered over them.
  const setupPending = useSetupDue(preferences.integrations);
  const inSetup = useSetupScene().on || !accountReady || setupPending;
  const session = useSession();
  const hasDevice = session?.hasDevice;
  // Claude Code or Codex was updated on their computer: the models and usage on this page are read again at once.
  const programs = session?.programs;
  const programsHere = useRef(programs);
  useEffect(() => {
    const before = programsHere.current;
    programsHere.current = programs;
    if (before !== undefined && programs !== undefined && before !== programs) void recheckAgentRuntime();
  }, [programs]);
  // In Spectra for desktop this page runs inside the app that holds Bridge.
  const desktop = useDesktop();
  // A computer removed or disconnected on purpose (here or in Bridge itself)
  // waits for a person to connect it again instead of joining by itself.
  const unjoined =
    checked &&
    discovery.kind === "running" &&
    !discovery.health.disconnectedHere &&
    !status?.paired &&
    !bridgeRemovedHere();
  const [activation, setActivation] = useState(0);
  useEffect(() => {
    const activate = () => {
      if (rejoinInFlight || document.visibilityState !== "visible" || !document.hasFocus()) return;
      void refresh().then(() => {
        if (rejoinInFlight || !accountStorageMatches(revision)) return;
        rejoinAttempted = false;
        setActivation((value) => value + 1);
      });
    };
    window.addEventListener("focus", activate);
    document.addEventListener("visibilitychange", activate);
    return () => {
      window.removeEventListener("focus", activate);
      document.removeEventListener("visibilitychange", activate);
    };
  }, [refresh, revision]);
  const rejoinable = unjoined && !(rejoinRevision === revision && rejoinAttempted);
  useEffect(() => {
    if (rejoinRevision !== revision) {
      rejoinRevision = revision; rejoinAttempted = false;
    }
    if (checked && status?.paired) { rejoinAttempted = true; return; }
    if (!unjoined || rejoinAttempted || rejoinInFlight || !isAuthenticated || document.visibilityState !== "visible" || !document.hasFocus()) return;
    let live = true;
    rejoinAttempted = true;
    rejoinInFlight = true;
    void rejoinBridge(requestPairing).then((joined) => {
      if (!live || !accountStorageMatches(revision)) return;
      if (joined) {
        window.dispatchEvent(new StorageEvent("storage", { key: BRIDGE_SESSION_STORAGE_KEY }));
      }
    }).finally(() => {
      rejoinInFlight = false;
      if (!accountStorageMatches(revision)) setActivation((value) => value + 1);
    });
    return () => { live = false; };
  }, [activation, checked, isAuthenticated, requestPairing, revision, status?.paired, unjoined]);
  // The choice stays with the person; Bridge hears it whenever it's here to listen.
  const joined = Boolean(status?.paired);
  const { storeId, bridgeMoves } = useDeviceState();
  const workSettings = useQuery(api.deviceWorks.settings, isAuthenticated ? (storeId ? { storeId } : {}) : "skip");
  useEffect(() => {
    if (!joined || !hydrated) return;
    // Connected computers stay reachable by the person's own Spectra, so its AI
    // can see file names and offer to sync them even when the server is hosted.
    void setBridgeAgentHub(true)
      .catch(() => undefined)
      .then(() => { if (accountStorageMatches(revision)) recheckAgentRuntime(); });
  }, [hydrated, joined, revision]);
  useEffect(() => {
    if (workSettings) publishDeviceState({ storage: workSettings.storage, storageKnown: true });
  }, [workSettings]);
  const [storeKnown, setStoreKnown] = useState(false);
  useEffect(() => {
    if (!joined) {
      publishDeviceState({ storeId: null, storeAsked: false, bridgeMoves: false });
      setStoreKnown(false);
      return;
    }
    let live = true;
    // Joining is the news here, and availability hears about it a moment later.
    void deviceStoreSummary({ evenIfAway: true })
      .then((summary) => {
        if (!live) return;
        publishDeviceState({ storeId: summary.storeId, storeAsked: true, bridgeMoves: summary.moves === true });
        setStoreKnown(true);
      })
      // An older Bridge has no store; work simply stays in the cloud until it updates.
      .catch(() => { if (live) publishDeviceState({ storeId: null, storeAsked: true }); });
    return () => {
      live = false;
    };
  }, [joined]);
  const backupUploadUrl = useMutation(api.deviceWorks.backupUploadUrl);
  const recordBackup = useMutation(api.deviceWorks.recordBackup);
  const convex = useConvex();
  // A hand-over addressed to this computer is merged as soon as it is known.
  const handOvers = workSettings?.handOvers?.join(",") ?? "";
  useEffect(() => {
    if (!storeKnown || !storeId || !handOvers) return;
    void mergeHandOvers(handOvers.split(","), () => convex.query(api.deviceWorks.handOverBackups, { storeId })).catch(() => undefined);
  }, [convex, handOvers, storeId, storeKnown]);
  // Made online only because this computer was away: here now, they come to it.
  const awaiting = workSettings?.awaiting?.join(",") ?? "";
  useEffect(() => {
    if (!storeKnown || !storeId || !awaiting) return;
    const timer = window.setTimeout(() => {
      void bringAwaitingWorks(awaiting.split(","), storeId).then((moved) => {
        if (moved) toast.success(`${moved === 1 ? "An artifact" : `${moved} artifacts`} made while Spectra for desktop was away ${moved === 1 ? "is" : "are"} on this computer now.`);
      }).catch(() => undefined);
    // A Bridge that moves works itself brings them; the page is only there if it can't.
    }, bridgeMoves ? AWAITING_LEFT_MS : 8_000);
    return () => window.clearTimeout(timer);
  }, [awaiting, bridgeMoves, storeId, storeKnown]);
  useEffect(() => {
    if (!storeKnown || !workSettings || !storeId || !("handOvers" in workSettings)) return;
    const server: BackupServer = {
      uploadUrl: () => backupUploadUrl({ blobs: true }),
      record: (input) => recordBackup({ ...input, storageId: input.storageId as Id<"_storage"> | undefined }),
    };
    const check = async () => {
      await retryPendingRemovals().catch(() => undefined);
      // Edits written here after a work moved to another computer go to it first.
      await handOverEdits(workSettings, {
        ...server,
        targets: (artifactIds) => convex.query(api.deviceWorks.handOverTargets, { storeId, artifactIds }),
      }).catch(() => undefined);
      if (!backupIsDue(workSettings)) return;
      await backUpNow(workSettings, server).catch(() => undefined);
    };
    const first = window.setTimeout(() => void check(), BACKUP_SETTLE_MS);
    const later = window.setInterval(() => void check(), BACKUP_CHECK_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(later);
    };
  }, [backupUploadUrl, convex, recordBackup, storeId, storeKnown, workSettings]);
  useEffect(() => {
    if (!checked || hasDevice === undefined) return;
    if (joined) publishBridgeAvailability("ready");
    else if (discovery.kind === "running") publishBridgeAvailability("not-connected");
    else publishBridgeAvailability(hasDevice ? "not-running" : "not-installed");
  }, [checked, discovery.kind, hasDevice, joined]);
  useEffect(() => {
    const reached = () => toast.dismiss("bridge-entry");
    window.addEventListener(RELAY_REACHED_EVENT, reached);
    return () => window.removeEventListener(RELAY_REACHED_EVENT, reached);
  }, []);
  useEffect(() => {
    // Joined, or Setup has the app: nothing is left to offer.
    if (inSetup || joined) return void toast.dismiss("bridge-connect-offer");
    if (!unjoined || rejoinable || pathname.startsWith("/connections") || setupJustEnded()) return;
    // It usually joins by itself a moment after it starts; only one that doesn't needs a press.
    const offer = window.setTimeout(() => {
      if (offeredRecently()) return;
      toast.info("Spectra for desktop is on this computer. Connect it to sync your files.", {
        id: "bridge-connect-offer",
        action: { label: "Connect", onClick: () => router.push("/connections/computers?connect=1") },
      });
    }, CONNECT_OFFER_MS);
    return () => window.clearTimeout(offer);
  }, [inSetup, joined, pathname, rejoinable, router, unjoined]);
  useEffect(() => {
    if (joined || discovery.kind === "running" || inSetup) {
      toast.dismiss("bridge-entry");
      publishBridgeEntryIssue(null);
      // Held back for Setup or the tour, it is offered once they are done.
      if (inSetup) entryPromptShown = false;
      return;
    }
    if (!checked || hasDevice === undefined || desktop) return;
    if (bridgePlatform() === "other") return;
    const kept = workSettings?.storage !== "cloud";
    const issue: BridgeIssue | null = sealedBrowser()
      ? hasDevice
        ? { title: "Safari can't connect to Spectra for desktop", detail: "Use Spectra's own window, or Chrome.", fix: { label: "Open Computers", href: "/connections/computers" } }
        : { title: "Spectra for desktop isn't installed", detail: "Install it, then use its own window or Chrome: Safari can't connect to it.", fix: { label: "Get the app", href: "/connections/computers" } }
      : hasDevice
        ? {
            title: "Spectra for desktop isn't running",
            detail: kept ? "Your work on this computer waits until it's open." : "Your folders catch up once it's open.",
            fix: { label: "Open Computers", href: "/connections/computers" },
          }
        : kept
          ? { title: "Spectra for desktop isn't installed", detail: "It keeps your work on this computer.", fix: { label: "Get the app", href: "/connections/computers" } }
          : null;
    // The mark on Devices keeps it; the toast says it once, when it is first seen.
    publishBridgeEntryIssue(issue);
    // The work already opens through the hub: the Devices mark keeps the issue, the toast would mislead.
    // Setup has just asked about the app, and what leaving it out means: not again the moment it ends.
    if (!issue || entryPromptShown || pathname.startsWith("/connections") || relayReachedRecently() || setupJustEnded()) return;
    entryPromptShown = true;
    toast.warning(issue.detail ? `${issue.title}. ${issue.detail}` : issue.title, {
      id: "bridge-entry",
      duration: 8_000,
      action: { label: issue.fix.label, onClick: () => router.push(issue.fix.href) },
    });
  }, [checked, desktop, discovery.kind, hasDevice, inSetup, joined, pathname, router, workSettings?.storage]);
  // A downloaded update waits while a window is open; the person picks the moment.
  const updateReady = discovery.kind === "running" ? discovery.health.updateReady : undefined;
  useEffect(() => {
    publishDesktopUpdate(updateReady ?? null);
    if (!updateReady) { toast.dismiss("desktop-update"); return; }
    if (updateOffered === updateReady) return;
    updateOffered = updateReady;
    toast.info(`Spectra ${updateReady} is ready.`, {
      id: "desktop-update",
      description: "Restart when it suits you: the mark on Connections keeps the button.",
      duration: 8_000,
      action: { label: "Restart", onClick: () => void restartForUpdate() },
    });
  }, [updateReady]);
  // Spectra for desktop is here for the first time, for someone set up already: its own part of Setup
  // (08), the next time they aren't in the middle of something. Folders here already mean it isn't new,
  // unless they were picked in that part itself and it was left halfway.
  const newHere = !inSetup && storeKnown && workSettings !== undefined && preferences.integrations.desktopSetup === "pending" && status?.mounts !== undefined && ((!workSettings?.storage && status.mounts.length === 0) || desktopSetupBegun());
  const busyHere = /^\/(workspace|library)\/./.test(pathname) || /^\/(chat|code)/.test(pathname);
  useEffect(() => {
    if (newHere && !busyHere) offerDesktopSetup();
  }, [busyHere, newHere]);
  // Someone who was here before there was a choice hears about it once.
  useEffect(() => {
    if (inSetup || newHere || !storeKnown || !joined || !workSettings || workSettings.storage || pathname.startsWith("/connections")) return;
    if (askedWhereWorkLives()) return;
    toast.info("Your artifacts can now live on this computer.", {
      id: "work-home-offer",
      action: { label: "Choose", onClick: () => router.push("/connections/computers") },
    });
  }, [inSetup, joined, newHere, pathname, router, storeKnown, workSettings]);
  const undecided = joined && hydrated && !preferences.ai.runtimeChosen && !onPlan(readModelSettings(preferences.ai).main.maker);
  const deviceId = joined && isAuthenticated ? status?.deviceId : undefined;
  return (
    <>
      {undecided ? <OwnAgentByDefault onFound={(maker) => update("ai", { models: { main: maker } })} /> : null}
      {deviceId ? <NewWorksToDisk deviceId={deviceId} /> : null}
      {deviceId && storeKnown && storeId ? <WorkMoves storeId={storeId} bridgeMoves={bridgeMoves} /> : null}
      {deviceId && storeKnown && storeId ? <SharedOnline storeId={storeId} /> : null}
      <WorkHomeQuestion />
    </>
  );
}

/** Someone with their own subscription starts on it, until they choose otherwise. */
function OwnAgentByDefault({ onFound }: { onFound: (maker: "codex" | "claude") => void }) {
  const { status } = useAgentRuntime();
  const found = status?.claude.state === "ready" ? "claude" : status?.codex.state === "ready" ? "codex" : null;
  useEffect(() => {
    if (found) onFound(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when one is found.
  }, [found]);
  return null;
}
