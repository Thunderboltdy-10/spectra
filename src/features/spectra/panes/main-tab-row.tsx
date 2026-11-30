"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Icon } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { spectraBus } from "../events";
import { getSpectraArtifact, getSpectraThread, keptSpectraThreads } from "../data/api";
import { presentArtifact } from "../artifacts/presentation";
import { threadName } from "../threads/threads-model";
import { isActiveRunStatus, useRunTabs } from "../island/run-tabs";
import { cycle, seedForAddress, type PaneName, type PaneTab } from "./pane-model";
import { usePanes } from "./pane-store";
import { TAB_MIME, closePaneTab, dropIndexAt, goTo, land, openBeside, openInMain, setPaneNavigator } from "./pane-drop";

/*
 * Main's row of tabs (01, "Panes and tabs"), along the top of the page. The
 * tab in front follows the address; the Library and a workspace unfold, in
 * their tab's place, into their own open works (the shell slot).
 */

const TABBED = ["/library", "/workspace"];
const under = (pathname: string, roots: readonly string[]) => roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));

export function MainTabRow() {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useSpectraRouter();
  const { main, mainActive, hydrated, drag, over } = usePanes();
  const rowRef = useRef<HTMLDivElement>(null);
  const tabbed = under(pathname, TABBED);
  const running = useRunningThreads();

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

  const activeIndex = main.findIndex((tab) => tab.id === mainActive);
  const dragging = Boolean(drag);
  const gap = over?.pane === "main" ? over.index : null;

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!usePanes.getState().drag && !event.dataTransfer.types.includes(TAB_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (rowRef.current) usePanes.getState().setOver({ pane: "main", index: dropIndexAt(rowRef.current, event.clientX) });
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    const state = usePanes.getState();
    if (!state.drag) return;
    event.preventDefault();
    const index = rowRef.current ? dropIndexAt(rowRef.current, event.clientX) : state.main.length;
    land(state.drag, { pane: "main", index });
    state.setDrag(null);
  };

  return (
    <div
      className="pane-row pane-row--main"
      data-pane-drop="main"
      data-dropping={dragging || undefined}
      data-over={gap !== null || undefined}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) usePanes.getState().setOver(null);
      }}
      onDrop={onDrop}
    >
      <div ref={rowRef} className="pane-row-tabs" data-pane-row role="tablist" aria-label="Open tabs">
        {main.map((tab, index) => {
          const unfolded = tabbed && index === activeIndex;
          return (
            <PaneTabChip
              key={tab.id}
              pane="main"
              tab={tab}
              active={tab.id === mainActive}
              working={tab.kind === "thread" && running.has(tab.ref)}
              hidden={unfolded}
              style={{ order: index * 2 }}
              onActivate={() => {
                usePanes.getState().activate("main", tab.id);
                goTo(tab.href);
              }}
              onClose={() => closePaneTab("main", tab.id)}
            />
          );
        })}
        {gap !== null ? <span aria-hidden className="pane-gap" style={{ order: gap * 2 - 1 }} /> : null}
        {/* The Library's and a workspace's own tabs (StudioTabRail) unfold here, in their tab's place. */}
        <div
          id="spectra-shell-tab-slot"
          data-main-row=""
          className="pane-slot"
          hidden={!tabbed}
          style={{ order: Math.max(0, activeIndex) * 2 } as CSSProperties}
        />
        <span className="flex" style={{ order: 9999 }}>
          <Tooltip label="New tab" side="bottom">
            <button type="button" aria-label="New tab" className="pane-new" onClick={() => openInMain(seedForAddress("/home"))}>
              <Icon name="add" size={14} />
            </button>
          </Tooltip>
        </span>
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
}: {
  pane: PaneName;
  tab: PaneTab;
  active: boolean;
  working?: boolean;
  hidden?: boolean;
  style?: CSSProperties;
  onActivate: () => void;
  onClose: () => void;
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
      <button type="button" aria-label={`Close ${tab.title}`} className="pane-tab-close" onClick={onClose}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/** Threads Spectra is working in now, for the tabs' working dot. */
export function useRunningThreads() {
  const runs = useRunTabs();
  return useMemo(() => new Set(runs.filter((run) => isActiveRunStatus(run.run.status)).map((run) => run.threadId)), [runs]);
}

/** Names artifact and thread tabs once, from what is kept, else from the server. */
function useTitles(tabs: readonly PaneTab[]) {
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const tab of tabs) {
      const key = `${tab.kind}:${tab.ref}`;
      if (tab.kind === "page" || asked.current.has(key)) continue;
      asked.current.add(key);
      const name = usePanes.getState().retitle;
      if (tab.kind === "thread") {
        const kept = keptSpectraThreads({ brief: true })?.threads.find((thread) => thread._id === tab.ref);
        if (kept) name("thread", tab.ref, threadName(kept));
        else void getSpectraThread(tab.ref).then(({ thread }) => name("thread", tab.ref, threadName(thread))).catch(() => undefined);
      } else {
        void getSpectraArtifact(tab.ref)
          .then(({ artifact }) => name("artifact", tab.ref, artifact.title || "Untitled", presentArtifact(artifact).glyph))
          .catch(() => undefined);
      }
    }
  }, [tabs]);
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
      const pane = state.focus === "side" && state.side.length ? "side" : "main";
      const activeId = pane === "main" ? state.mainActive : state.sideActive;
      if (event.key === "Tab") {
        const next = cycle(state, pane, event.shiftKey ? -1 : 1);
        if (!next) return;
        event.preventDefault();
        state.activate(pane, next.id);
        if (pane === "main") goTo(next.href);
        return;
      }
      if ((event.key === "w" || event.key === "W") && !event.shiftKey && !event.altKey && activeId) {
        event.preventDefault();
        closePaneTab(pane, activeId);
        return;
      }
      if (event.altKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        const to: PaneName = event.key === "ArrowRight" ? "side" : "main";
        const from: PaneName = to === "side" ? "main" : "side";
        const id = from === "main" ? state.mainActive : state.sideActive;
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
 * Ctrl+click or a middle click on a rail destination or thread opens it in a
 * new tab; a Shift+click on a thread or artifact link opens it beside.
 */
function useNewTabClicks() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const opening = (event.type === "click" && (event.ctrlKey || event.metaKey)) || (event.type === "auxclick" && event.button === 1);
      if (!opening || event.defaultPrevented) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(".spectra-shell-sidebar a[href], [data-pane-link] a[href], a[data-pane-link]") : null;
      const href = link?.getAttribute("href");
      if (!href || !href.startsWith("/")) return;
      event.preventDefault();
      event.stopPropagation();
      const seed = seedForAddress(href);
      if (event.shiftKey && seed.kind !== "page" && openBeside(seed)) return;
      openInMain(seed);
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
