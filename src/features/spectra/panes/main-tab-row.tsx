"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useConvex, type ConvexReactClient } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { spectraBus } from "../events";
import { getSpectraArtifact, getSpectraThread, keptSpectraThreads } from "../data/api";
import { presentArtifact } from "../artifacts/presentation";
import { threadName } from "../threads/threads-model";
import { isActiveRunStatus, useRunTabs } from "../island/run-tabs";
import { cycle, frontBeside, seedForAddress, type PaneName, type PaneTab } from "./pane-model";
import { LibrarySideToggle } from "../organization/library-side-store";
import { usePanes } from "./pane-store";
import { TAB_MIME, closePaneTab, dropIndexAt, land, openBeside, setPaneNavigator, showBeside } from "./pane-drop";

/*
 * The row along the top of the page (01, "Panes and tabs"). Only the Library
 * and a workspace have one: their open works, as tabs (the shell slot). Other
 * pages are reached from the rail and keep the whole height. Main still
 * follows the address underneath, so moving a thread beside and back works
 * the same everywhere.
 */

const TABBED = ["/library", "/mail", "/workspace"];
const under = (pathname: string, roots: readonly string[]) => roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));

export function MainTabRow() {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useSpectraRouter();
  const { main, hydrated, drag, over } = usePanes();
  const rowRef = useRef<HTMLDivElement>(null);
  const tabbed = under(pathname, TABBED);

  useEffect(() => {
    setPaneNavigator((href) => void router.push(href));
  }, [router]);

  useLayoutEffect(() => usePanes.getState().hydrate(), []);

  const address = `${pathname}${search.size ? `?${search.toString()}` : ""}`;
  useEffect(() => {
    if (hydrated) usePanes.getState().follow(address);
  }, [address, hydrated]);

  useTitles(main);
  usePaneKeys();
  useNewTabClicks();

  const dragging = Boolean(drag);
  const gap = over?.pane === "main" ? over.index : null;

  // The Library draws its own tabs in this row from elsewhere in the app, so the row listens to the page itself.
  const row = useRef<HTMLDivElement>(null);
  const indexAt = (x: number) => (rowRef.current ? dropIndexAt(rowRef.current, x) : usePanes.getState().main.length);
  const onOver = useEffectEvent((event: DragEvent) => {
    if (!usePanes.getState().drag && !event.dataTransfer?.types.includes(TAB_MIME)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    usePanes.getState().setOver({ pane: "main", index: indexAt(event.clientX) });
  });
  const onDrop = useEffectEvent((event: DragEvent) => {
    const state = usePanes.getState();
    if (!state.drag) return;
    event.preventDefault();
    land(state.drag, { pane: "main", index: indexAt(event.clientX) });
    state.setDrag(null);
  });
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const over = (event: DragEvent) => onOver(event);
    const drop = (event: DragEvent) => onDrop(event);
    element.addEventListener("dragover", over);
    element.addEventListener("drop", drop);
    return () => {
      element.removeEventListener("dragover", over);
      element.removeEventListener("drop", drop);
    };
  }, []);

  return (
    <div
      ref={row}
      className="pane-row pane-row--main"
      data-pane-drop="main"
      data-dropping={dragging || undefined}
      data-over={gap !== null || undefined}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) usePanes.getState().setOver(null);
      }}
    >
      <LibrarySideToggle className="pane-library-side" />
      <div ref={rowRef} className="pane-row-tabs" data-pane-row>
        {/* The Library's and a workspace's own tabs (StudioTabRail) render here. */}
        <div id="spectra-shell-tab-slot" data-main-row="" className="pane-slot" hidden={!tabbed} />
        {gap !== null ? <span aria-hidden className="pane-gap" /> : null}
      </div>
    </div>
  );
}

/** One tab, in either row: glyph, name, a working dot, close. Drags with the browser's own drag. */
export function PaneTabChip({
  pane,
  tab,
  active,
  working,
  hidden,
  style,
  onActivate,
  onClose,
  onExpand,
  only,
}: {
  pane: PaneName;
  tab: PaneTab;
  active: boolean;
  working?: boolean;
  hidden?: boolean;
  style?: CSSProperties;
  onActivate: () => void;
  onClose: () => void;
  /** Opens what the tab holds on its own, in the main row (the Side's tabs). */
  onExpand?: () => void;
  /** The one tab there is: nothing would be left behind it, so it has no cross. */
  only?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      role="presentation"
      data-pane-tab={tab.id}
      data-active={active || undefined}
      data-kind={tab.kind}
      hidden={hidden}
      className="pane-tab"
      style={style}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(TAB_MIME, JSON.stringify({ id: tab.id, pane }));
        event.dataTransfer.setData("text/uri-list", new URL(tab.href, window.location.origin).toString());
        if (ref.current) event.dataTransfer.setDragImage(ref.current, 24, 16);
        // The tab's own place empties a beat later, so the browser keeps the picture it took.
        window.requestAnimationFrame(() => ref.current?.setAttribute("data-dragging", ""));
        const { kind, ref: what, href, title, glyph } = tab;
        usePanes.getState().setDrag({ seed: { kind, ref: what, href, title, glyph }, from: { pane, id: tab.id } });
      }}
      onDragEnd={() => {
        ref.current?.removeAttribute("data-dragging");
        usePanes.getState().setDrag(null);
      }}
      onAuxClick={(event: ReactMouseEvent) => {
        if (event.button !== 1) return;
        event.preventDefault();
        onClose();
      }}
    >
      <button type="button" role="tab" aria-selected={active} className="pane-tab-body" title={tab.title} onClick={onActivate}>
        <span className="pane-tab-glyph">
          <Icon name={tab.glyph} size={14} />
          {working ? <span className="pane-tab-working" aria-label="Spectra is working here" /> : null}
        </span>
        <span className="pane-tab-title">{tab.title}</span>
      </button>
      {onExpand ? (
        <button type="button" aria-label={`Open ${tab.title} full screen`} title="Full screen" className="pane-tab-close pane-tab-expand" onClick={onExpand}>
          <Icon name="openFull" size={12} />
        </button>
      ) : null}
      {only ? null : (
        <button type="button" aria-label={`Close ${tab.title}`} title="Close" className="pane-tab-close" onClick={onClose}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
}

/** Threads Spectra is working in now, for the tabs' working dot. */
export function useRunningThreads() {
  const runs = useRunTabs();
  return useMemo(() => new Set(runs.filter((run) => isActiveRunStatus(run.run.status)).map((run) => run.threadId)), [runs]);
}

/**
 * The names of these tabs, in one question that reads no work's content. What
 * isn't in the person's own Library (shared with them, say) is read itself.
 */
export async function nameTabs(convex: Pick<ConvexReactClient, "query">, tabs: readonly PaneTab[]) {
  const name = usePanes.getState().retitle;
  const found = await convex
    .query(api.orgTree.liveIdentities, {
      sources: tabs.slice(0, 64).map((tab) => ({ kind: tab.kind === "thread" ? ("thread" as const) : ("work" as const), sourceId: tab.ref })),
    })
    .then(({ identities }) => new Map(identities.map((row) => [`${row.kind}:${row.sourceId}`, row])))
    .catch(() => null);
  for (const tab of tabs) {
    if (tab.kind === "thread") {
      const row = found?.get(`thread:${tab.ref}`);
      if (row) name("thread", tab.ref, threadName({ title: row.name, summaryShort: row.summary ?? undefined }));
      else void getSpectraThread(tab.ref).then(({ thread }) => name("thread", tab.ref, threadName(thread))).catch(() => undefined);
      continue;
    }
    const row = found?.get(`work:${tab.ref}`);
    if (row?.blueprintKey)
      name("artifact", tab.ref, row.name || "Untitled", presentArtifact({ _id: tab.ref, blueprintKey: row.blueprintKey, title: row.name, nativeFormat: row.nativeFormat }).glyph);
    else
      void getSpectraArtifact(tab.ref)
        .then(({ artifact }) => name("artifact", tab.ref, artifact.title || "Untitled", presentArtifact(artifact).glyph))
        .catch(() => undefined);
  }
}

/** Names artifact and thread tabs once, from what is kept, else from the server. */
function useTitles(tabs: readonly PaneTab[]) {
  const convex = useConvex();
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const unnamed: PaneTab[] = [];
    // A tab that closed is named again if it comes back.
    const here = new Set(tabs.map((tab) => `${tab.kind}:${tab.ref}`));
    for (const key of asked.current) if (!here.has(key)) asked.current.delete(key);
    for (const tab of tabs) {
      const key = `${tab.kind}:${tab.ref}`;
      if (tab.kind === "page" || asked.current.has(key)) continue;
      asked.current.add(key);
      const name = usePanes.getState().retitle;
      if (tab.kind === "thread") {
        const kept = keptSpectraThreads({ brief: true })?.threads.find((thread) => thread._id === tab.ref);
        if (kept) name("thread", tab.ref, threadName(kept));
        else unnamed.push(tab);
      } else unnamed.push(tab);
    }
    if (unnamed.length) void nameTabs(convex, unnamed);
  }, [convex, tabs]);
  useEffect(() => spectraBus.on("thread.named", ({ threadId, title }) => usePanes.getState().retitle("thread", threadId, title)), []);
}

/**
 * Ctrl+W closes the tab, Ctrl+Tab and Ctrl+Shift+Tab move along the row of the
 * pane in use, Ctrl+Alt+→ / ← moves the tab to the other pane. A browser keeps
 * Ctrl+W and Ctrl+Tab for itself; Spectra's own window passes them through.
 */
function usePaneKeys() {
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const side = event.target instanceof Element && event.target.closest("[data-pane='side']");
      usePanes.getState().setFocus(side ? "side" : "main");
    };
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const state = usePanes.getState();
      // The Side's row answers here; the top row is the Library's own.
      const front = frontBeside(state, state.page);
      const beside = state.focus === "side" && !state.sideTucked && front;
      if (beside && event.key === "Tab") {
        const next = cycle(state, "side", event.shiftKey ? -1 : 1, state.page);
        if (!next) return;
        event.preventDefault();
        showBeside(next);
        return;
      }
      if (beside && (event.key === "w" || event.key === "W") && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        closePaneTab("side", front.id);
        return;
      }
      if (event.altKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        const to: PaneName = event.key === "ArrowRight" ? "side" : "main";
        const from: PaneName = to === "side" ? "main" : "side";
        const id = from === "main" ? state.mainActive : front?.id;
        const tab = state[from].find((entry) => entry.id === id);
        if (!tab) return;
        event.preventDefault();
        const { kind, ref, href, title, glyph } = tab;
        land({ seed: { kind, ref, href, title, glyph }, from: { pane: from, id: tab.id } }, { pane: to, index: state[to].length });
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}

/**
 * Ctrl+Shift+click on a thread or artifact link opens it beside. A plain
 * Ctrl+click or middle click stays the browser's own (a new browser tab).
 */
function useNewTabClicks() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const opening = event.type === "click" && (event.ctrlKey || event.metaKey) && event.shiftKey;
      if (!opening || event.defaultPrevented) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(".spectra-shell-sidebar a[href], [data-pane-link] a[href], a[data-pane-link]") : null;
      const href = link?.getAttribute("href");
      if (!href || !href.startsWith("/")) return;
      const seed = seedForAddress(href);
      if (seed.kind === "page") return;
      event.preventDefault();
      event.stopPropagation();
      openBeside(seed);
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("auxclick", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("auxclick", onClick, true);
    };
  }, []);
}

/** The faint glow a pane wears while something could drop into it. */
export function paneGlow(dropping: boolean, over: boolean) {
  return cn(dropping && "pane-can-drop", over && "pane-drop-over");
}
