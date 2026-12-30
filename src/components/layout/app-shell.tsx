"use client";

import { DesktopOpenListener } from "@/features/spectra/desktop/desktop-open";
import { AutocorrectMount } from "@/features/spectra/writing/autocorrect-host";
import { Suspense, useLayoutEffect, useMemo, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useAccountStorageReady } from "../account-storage-boundary";
import { AccountConnectionState } from "../account-connection-state";
import { AccountGate } from "../account-gate";
import { captureSpectraNavigation, useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { SignedInContinue } from "@/components/signed-in-continue";
import { UniversalKBarMount } from "@/features/spectra/components/universal-kbar-mount";
import { ViewportReadinessMount } from "@/features/spectra/components/viewport-readiness-mount";
import { cn } from "@/lib/utils";
import { KeyboardShortcutsHelp, KeyboardShortcutsRegistrar } from "@/components/keyboard-shortcuts";
import { RouteSidePanelHost } from "@/features/spectra/components/route-side-panel-host";
import { EmbedElsewhereMount } from "@/features/spectra/components/embed-elsewhere";
import { IslandHost } from "@/features/spectra/island/island-host";
import { spectraObjectKey, useSpectraContextStore } from "@/stores/spectra-context-store";
import { AroundThePage } from "@/components/global-error-boundary";
import { artifactIdFromSpectraLocation } from "@/features/spectra/pages/shell-location";
import { ProductOfflineBanner } from "@/features/spectra/bridge/product-offline-banner";
import { BridgeConnection, BridgeDiscoveryMount } from "@/features/spectra/bridge/bridge-discovery-mount";
import { LivePulseMount } from "@/features/spectra/threads/live-pulse-mount";
import { DeviceJobsMount } from "@/features/spectra/device-jobs/at-work";
import { SchoolSetupMount } from "@/features/spectra/school/school-setup-mount";
import { TaskMoveMount } from "@/features/spectra/school/task-move";
import { SchoolTaskCardHost } from "@/features/spectra/school/school-task-host";
import { useStartPage } from "@/features/spectra/settings/use-start-page";
import { FirstRunMount } from "@/features/spectra/onboarding/first-run-mount";
import { HelpMount } from "@/features/spectra/onboarding/page-guide";
import { SetupMount } from "@/features/spectra/onboarding/setup-mount";
import { SetupGuard } from "@/features/spectra/onboarding/setup-guard";
import { SETUP_OPENS, useSetupScene } from "@/features/spectra/onboarding/setup-scene";
import { useSetupAhead, useSetupOnScreen } from "@/features/spectra/onboarding/setup-state";
import { AppChoreographyMount } from "@/features/spectra/collaboration/app-choreography-host";
import { spectraBus } from "@/features/spectra/events";
import { ActivityBeat } from "@/features/spectra/activity/activity-beat";
import { rememberPagePlace, showPage } from "@/features/spectra/components/page-sides";
import { ConnectSheetMount } from "@/features/spectra/connections/connect-sheet-mount";
import { ShareHost } from "@/features/spectra/components/share/share-anywhere";
import { SourceWalksMount } from "@/features/spectra/connectors/source-walks";
import { MainTabRow } from "@/features/spectra/panes/main-tab-row";
import { BesideSlot } from "@/features/spectra/panes/beside-place";
import { SideDropZone } from "@/features/spectra/panes/side-tab-row";
import { TileDropLayer } from "@/features/spectra/panes/tile-drop";
import { Tray } from "@/features/spectra/tray/tray-mount";
import { WorkUnitsMount } from "@/features/spectra/work-units/work-units-mount";
import { SchedulesMount } from "@/features/spectra/schedules/schedules-mount";
import { useLayoutProfile } from "@/features/spectra/shell/layout-profile";
import { useHoldForMenu, usePhone } from "@/features/spectra/shell/phone";
import { pageAhead } from "./page-ahead";
import { PhoneBar } from "./phone-bar";
import { Rail } from "./rail";
import { ScrollMemory } from "./scroll-memory";
import { PageFind } from "./page-find";
import { WindowDropGuard } from "./window-drop-guard";

const under = (pathname: string, roots: readonly string[]) =>
  roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));

/** Pages that manage their own scrolling. */
const FIXED_PAGES = ["/agents", "/calendar", "/code", "/home", "/library", "/workspace"];
/** Pages that keep open works as tabs. */
const TABBED_PAGES = ["/library", "/mail", "/workspace"];

export function AppShell({ children, onOpenElsewhere, seenBy }: { children: ReactNode; /** Shows a page in the person's browser, where this window is inside another app. */ onOpenElsewhere?: (path: string) => void; /** The assistant beside this window, which is told what is open in it. */ seenBy?: string }) {
  const ready = useAccountStorageReady();
  return ready ? (
    <AccountGate bare={<main id="main-content" className="min-h-dvh overflow-y-auto bg-[var(--bg-primary)]">{children}</main>}>
      <AppShellContent onOpenElsewhere={onOpenElsewhere} seenBy={seenBy}>{children}</AppShellContent>
    </AccountGate>
  ) : (
    <AccountConnectionState />
  );
}

function AppShellContent({ children, onOpenElsewhere, seenBy }: { children: ReactNode; onOpenElsewhere?: (path: string) => void; seenBy?: string }) {
  const { rail, island, ownWindow } = useLayoutProfile();
  const phone = usePhone();
  useHoldForMenu();
  const router = useRouter();
  const pathname = usePathname();
  const ahead = useMemo(() => pageAhead((path) => router.prefetch(path)), [router]);
  const noScroll = under(pathname, FIXED_PAGES);
  const workTabs = !phone && under(pathname, TABBED_PAGES);
  // Setup has the app to itself (08): it says what of it is out (setup-scene.ts), and nothing leads away.
  const setupHere = useSetupOnScreen();
  const setupAhead = useSetupAhead();
  const settingUp = (setupHere || setupAhead) && ownWindow;
  const setupNow = useSetupScene();
  const scene = settingUp && !setupNow.on ? SETUP_OPENS : setupNow;
  const stage = settingUp && scene.stage;
  useLayoutEffect(() => {
    if (!settingUp) return;
    const root = document.documentElement;
    root.dataset.spectraSetup = stage ? "stage" : "beside";
    return () => void delete root.dataset.spectraSetup;
  }, [settingUp, stage]);
  useStartPage();

  useLayoutEffect(() => {
    // The persisted work session is deliberately restored after mount. This
    // keeps SSR and the first client tree identical while still restoring tabs
    // before the browser paints the settled shell.
    void useSpectraContextStore.persist.rehydrate();
    settleRestoredWorkToAddress();
  }, []);

  // Each page brings back what it had open before anything is drawn.
  useLayoutEffect(() => showPage(window.location.pathname, window.location.search), [pathname]);

  /* The stage starts where the rail ends: both read --spectra-rail-width
     (spectra-field.css), so they agree before and after hydration. */
  return (
    <div
      onPointerOverCapture={ahead}
      onFocusCapture={ahead}
      onClickCapture={(event) => {
        rememberPagePlace();
        captureSpectraNavigation(event);
      }}
      style={{
        minHeight: "100dvh",
        ...(noScroll ? { height: "100dvh", overflow: "hidden" } : {}),
      }}
      className="spectra-app-shell min-h-dvh pl-[var(--spectra-rail-width,232px)] text-[var(--text-primary)] transition-[padding] duration-[var(--motion-base)] ease-standard"
    >
      {settingUp ? null : <KeyboardShortcutsRegistrar
        onNewChat={() => spectraBus.emit("island.compose", { fresh: true })}
        onOpenSettings={() => router.push("/settings")}
        onFocusComposer={() => spectraBus.emit("island.compose", {})}
        onFocusSearch={() => spectraBus.emit("threads.open", {})}
      />}
      <KeyboardShortcutsHelp />
      {ownWindow ? <SignedInContinue /> : null}
      {settingUp ? null : <AroundThePage><UniversalKBarMount /></AroundThePage>}
      {ownWindow ? <DesktopOpenListener /> : null}
      {rail === "side" && !phone && !stage ? <SetupGuard on={settingUp}><AroundThePage><Rail onOpenElsewhere={onOpenElsewhere} seenBy={seenBy} /></AroundThePage></SetupGuard> : null}
      <div
        data-shell-sheet=""
        data-tabbed={workTabs ? "" : undefined}
        data-split-host=""
        className={cn(
          "spectra-sheet relative flex min-h-0",
          noScroll && "overflow-hidden",
        )}
      >
        {/* The page's column: its row of tabs over it, the Side beside it from the sheet's top to its foot. */}
        <div className="spectra-sheet-page relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The island's light lives here, under the page: cards and the week sit on top of it (island-light.tsx). */}
        <div id="spectra-light-slot" aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden" />
        {/* The Library's row of open works (01, "Panes and tabs"), outside the content so "Skip to content" passes it. */}
        <header className="spectra-shell-tab-header pane-main-header shrink-0" hidden={!workTabs || stage}>
          <SetupGuard on={settingUp}><Suspense fallback={<div id="spectra-shell-tab-slot" hidden />}>
            <MainTabRow />
          </Suspense></SetupGuard>
        </header>
        <main id="main-content" tabIndex={-1} className={cn("relative flex min-h-0 flex-1 flex-col outline-none", noScroll && "overflow-hidden")}>
        {/* The computer's Bridge answers Spectra's own window, not one inside another app's page. */}
        {ownWindow ? (
          <>
            <AroundThePage><ProductOfflineBanner /></AroundThePage>
            <AroundThePage><BridgeDiscoveryMount /></AroundThePage>
            <AroundThePage><BridgeConnection /></AroundThePage>
            <AroundThePage><DeviceJobsMount /></AroundThePage>
          </>
        ) : null}
        <AroundThePage><LivePulseMount /></AroundThePage>
        <AroundThePage><ActivityBeat /></AroundThePage>
        <AroundThePage><AutocorrectMount /></AroundThePage>
        <AroundThePage><AppChoreographyMount /></AroundThePage>
        <AroundThePage><ViewportReadinessMount /></AroundThePage>
        <ScrollMemory />
        <PageFind />
        <WindowDropGuard />
        <div style={{ minHeight: 0 }} className="spectra-global-stage flex min-h-0 flex-1 overflow-hidden">
          <div className="relative min-h-0 min-w-0 flex-1" data-spectra-app-surface="true">
            {settingUp && !scene.page ? null : children}
          </div>
          <TileDropLayer />
          <SideDropZone />
        </div>
        {/* Code has a composer of its own: what is written there goes to an agent on this computer, never to Spectra. */}
        {island && (!settingUp || scene.island) ? <AroundThePage><IslandHost /></AroundThePage> : null}
        <AroundThePage><Tray /></AroundThePage>
        <AroundThePage><WorkUnitsMount /></AroundThePage>
        <AroundThePage><SchedulesMount /></AroundThePage>
        <AroundThePage><ShareHost /></AroundThePage>
        <AroundThePage><EmbedElsewhereMount /></AroundThePage>
        {ownWindow ? <AroundThePage><SchoolSetupMount /></AroundThePage> : null}
        <AroundThePage><TaskMoveMount /></AroundThePage>
        <AroundThePage><SchoolTaskCardHost /></AroundThePage>
        {ownWindow ? (
          <>
            <AroundThePage><FirstRunMount /></AroundThePage>
            {settingUp ? null : <AroundThePage><HelpMount /></AroundThePage>}
            <AroundThePage><SetupMount /></AroundThePage>
          </>
        ) : null}
        <AroundThePage><ConnectSheetMount /></AroundThePage>
        <AroundThePage><SourceWalksMount /></AroundThePage>
        </main>
        </div>
        <BesideSlot />
        <RouteSidePanelHost />
      </div>
      {/* On a phone the desk is under the page, not beside it. */}
      {rail === "side" && phone && !settingUp ? <AroundThePage><Suspense fallback={null}><PhoneBar onOpenElsewhere={onOpenElsewhere} seenBy={seenBy} /></Suspense></AroundThePage> : null}
    </div>
  );
}

/**
 * The address decides what is in front. A reload or a typed /library brings
 * back the works that were open, as tabs, but the one in front is the one the
 * address names; with none named, the page itself is, not whichever work
 * happened to be in front last time.
 */
function settleRestoredWorkToAddress() {
  const store = useSpectraContextStore.getState();
  const active = store.activeOpenObjectKey;
  if (!active?.startsWith("artifact:")) return;
  const named = artifactIdFromSpectraLocation(window.location.pathname, window.location.search);
  if (active !== (named ? spectraObjectKey({ type: "artifact", id: named }) : undefined))
    store.deactivateObject();
}
