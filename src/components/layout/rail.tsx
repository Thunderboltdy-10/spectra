"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import { byRailGroup, RAIL_DESTINATIONS } from "@/features/spectra/app-map";
import { spectraBus } from "@/features/spectra/events";
import { commandTarget } from "@/components/ui/spectra-targets";
import { useSpectraRouter } from "@/features/spectra/hooks/use-spectra-router";
import { life } from "@/features/spectra/life/life";
import { useSpectraPreferences } from "@/features/spectra/settings/preference-store";
import { applyOrder, useDragReorder } from "@/components/ui/use-drag-reorder";
import { goToDestination, NoticesBell, useRailDestinations, useRailNotices } from "./rail-parts";
import { RailWork } from "./rail-work";
import { useLayoutProfile } from "@/features/spectra/shell/layout-profile";
import { cn } from "@/lib/utils";
import { CodeRailLink } from "@/features/spectra/code/projects/rail-link";
import { AccountMenu } from "./account-menu";
import { FeedbackButton } from "./feedback-button";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { DevicesIssueMark } from "@/features/spectra/bridge/bridge-issues";
import { OfflineMark } from "@/features/spectra/bridge/product-offline-banner";
import { HOME_PATH } from "@/features/spectra/chat/home-routes";

/*
 * The rail (SHELL.md, "The rail"): the prism and the name as the way home,
 * the destinations, the works and threads last worked on, and one account
 * row. Collapsed, the prism itself opens it again. It is 232 px wide, or 56 px of icons when collapsed — by the
 * user, by a crowded page, or below 1024 px. Its width is one CSS variable,
 * `--spectra-rail-width`, so the stage and the island follow it exactly. A
 * phone has the bar at its foot instead (phone-bar.tsx).
 */

export const RAIL_WIDTH = 232;
export const RAIL_COLLAPSED_WIDTH = 56;
const NARROW = "(max-width: 1023px)";
const WIDTH_KEY = "spectra:sidebar-width";
const RAIL_DEFAULT = 232;
const RAIL_MIN = 200;
const RAIL_MAX = 400;

function setRailWidth(width: number | null) {
  const root = document.documentElement;
  if (width === null) root.style.removeProperty("--spectra-rail-expanded-width");
  else root.style.setProperty("--spectra-rail-expanded-width", `${width}px`);
}

/** The open rail's right edge: drag it wider or narrower, like the side panels.
 * Double-click puts it back; arrow keys move it for the keyboard. */
function RailResizeHandle() {
  const [width, setWidth] = useState(RAIL_DEFAULT);
  useLayoutEffect(() => {
    const saved = Number(window.localStorage.getItem(WIDTH_KEY));
    if (!(saved >= RAIL_MIN && saved <= RAIL_MAX)) return;
    setWidth(saved);
    // The width the person chose comes back with the page, not only once they drag again.
    setRailWidth(saved);
  }, []);
  const commit = (next: number | null) => {
    const value = next === null ? RAIL_DEFAULT : Math.round(Math.min(RAIL_MAX, Math.max(RAIL_MIN, next)));
    setWidth(value);
    setRailWidth(next === null ? null : value);
    try {
      if (next === null) window.localStorage.removeItem(WIDTH_KEY);
      else window.localStorage.setItem(WIDTH_KEY, String(value));
    } catch {}
    // Pages that measure themselves look again once the rail has settled.
    window.dispatchEvent(new Event("resize"));
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-valuemin={RAIL_MIN}
      aria-valuemax={RAIL_MAX}
      aria-valuenow={width}
      tabIndex={0}
      className="spectra-rail-resize"
      onDoubleClick={() => commit(null)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        commit(width + (event.key === "ArrowRight" ? 16 : -16));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const root = document.documentElement;
        root.dataset.spectraRailResizing = "";
        document.body.style.cursor = "ew-resize";
        document.body.style.userSelect = "none";
        let latest = width;
        const move = (next: PointerEvent) => {
          latest = Math.round(Math.min(RAIL_MAX, Math.max(RAIL_MIN, next.clientX)));
          setRailWidth(latest);
        };
        const end = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", end);
          handle.removeEventListener("pointercancel", end);
          delete root.dataset.spectraRailResizing;
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          commit(latest);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end);
        handle.addEventListener("pointercancel", end);
      }}
    />
  );
}
const STORAGE_KEY = "spectra:sidebar-collapsed";

export type { RailDestination } from "@/features/spectra/app-map";
export { RAIL_DESTINATIONS };

/** Which destination is current. Threads have their own section below the destinations. */
export function activeRailDestination(pathname: string): string | null {
  return RAIL_DESTINATIONS.find(({ routes, exact }) => routes.some((route) => pathname === route || (!exact && pathname.startsWith(`${route}/`))))?.key ?? null;
}

export function pulseFrom(element: Element, strength = 0.7) {
  if (!life.on) return;
  const r = element.getBoundingClientRect();
  life.pulse(r.left + r.width / 2, r.top + r.height / 2, strength);
}

export function Rail({ onOpenElsewhere, seenBy }: { /** The page in the person's own browser, where this window is not one. */ onOpenElsewhere?: (path: string) => void; /** The assistant that is told what is open here. */ seenBy?: string }) {
  const { ownWindow } = useLayoutProfile();
  const pathname = usePathname();
  const router = useSpectraRouter();
  const { preferences, update: updatePreferences } = useSpectraPreferences();

  /* Geometry. The user's preference is stored; a crowded page
     (`shell.sidebarCrowd`) and a narrow window collapse the rail without
     rewriting it, and an explicit toggle meanwhile wins until they clear. */
  const [preferred, setPreferred] = useState(false);
  const [crowded, setCrowded] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [override, setOverride] = useState(false);
  // Until the stored preference and the window are read, the page keeps the state its boot script drew:
  // writing the first render's guess would widen the rail for a frame and animate it back.
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => {
    const kept = window.localStorage.getItem(STORAGE_KEY);
    // Beside a chat there is less width, so it starts as icons until the person opens it.
    setPreferred(kept === null ? !ownWindow : kept === "true");
    setSettled(true);
    const query = window.matchMedia?.(NARROW);
    if (!query) return;
    const sync = () => {
      setNarrow(query.matches);
      if (!query.matches) setOverride(false);
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [ownWindow]);
  useEffect(
    () =>
      spectraBus.on("shell.sidebarCrowd", ({ crowded: next }) => {
        setCrowded(next);
        if (!next) setOverride(false);
      }),
    [],
  );
  const collapsed = preferred || ((crowded || narrow) && !override);
  useLayoutEffect(() => {
    if (settled) document.documentElement.dataset.spectraSidebarCollapsed = String(collapsed);
  }, [collapsed, settled]);
  // The rail moves only once the page has arrived: a page that opens crowded starts railed, it does not shrink into it.
  const [moves, setMoves] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setMoves(true), 800);
    return () => window.clearTimeout(timer);
  }, []);
  const toggle = useCallback(() => {
    const next = !collapsed;
    setPreferred(next);
    window.localStorage.setItem(STORAGE_KEY, String(next));
    if (crowded || narrow) setOverride(!next);
    spectraBus.emit("shell.sidebarLayout", { collapsed: next });
  }, [collapsed, crowded, narrow]);

  // The old sidebar search finds threads now.
  useEffect(() => spectraBus.on("shell.focusSidebarSearch", () => spectraBus.emit("threads.open", {})), []);
  const active = activeRailDestination(pathname);

  const { identity, destinations } = useRailDestinations();
  const notices = useRailNotices();
  const mail = useQuery(api.mail.unread, {});

  /* The marker glides to whatever the pointer is over, and home again. */
  const navRef = useRef<HTMLElement>(null);
  const [marker, setMarker] = useState({ top: 0, height: 20, visible: false });
  const destinationOrder = useDragReorder({
    ids: useMemo(
      () =>
        byRailGroup(applyOrder(destinations, (destination) => destination.key, preferences.appearance.railOrder))
          .filter((destination) => destination.group !== "menu")
          .map((destination) => destination.key),
      [destinations, preferences.appearance.railOrder],
    ),
    onReorder: (railOrder) => updatePreferences("appearance", { railOrder }),
  });
  const railNavRef = useCallback(
    (node: HTMLElement | null) => {
      navRef.current = node;
      destinationOrder.containerRef.current = node;
    },
    [destinationOrder.containerRef],
  );
  const placeMarker = useCallback((element: Element | null) => {
    const nav = navRef.current;
    if (!nav || !element) return setMarker((current) => ({ ...current, visible: false }));
    const navBox = nav.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const height = Math.max(16, Math.round(box.height * 0.56));
    setMarker({ top: box.top - navBox.top + (box.height - height) / 2, height, visible: true });
  }, []);
  const settleMarker = useCallback(() => placeMarker(navRef.current?.querySelector("[aria-current='page']") ?? null), [placeMarker]);
  useLayoutEffect(() => settleMarker(), [active, collapsed, settleMarker, destinationOrder.order]);

  return (
    <>
      <aside
        aria-label="Spectra navigation"
        data-collapsed={collapsed}
        className={cn(
          "spectra-shell-sidebar fixed inset-y-0 left-0 z-chrome flex w-[var(--spectra-rail-width,232px)] flex-col overflow-hidden",
          moves && "transition-[width] duration-[var(--motion-base)] ease-standard",
        )}
      >
        {collapsed ? null : <RailResizeHandle />}
        <div className={cn("flex h-14 shrink-0 items-center gap-1", collapsed ? "justify-center px-2" : "pl-3 pr-2")}>
          {collapsed ? (
            <div className="relative">
            <Tooltip label="Open the rail" side="right">
              <button
                type="button"
                aria-label="Open the rail"
                data-rail-brand
                onClick={toggle}
                className="spectra-rail-opener grid size-9 shrink-0 place-items-center rounded-control outline-none hover:bg-[var(--bg-desk-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
              >
                <span className="spectra-rail-opener-brand">
                  <PrismLoader size={22} optics="dormant" interactive />
                </span>
                <Icon name="sidebar" size={18} className="spectra-rail-opener-glyph" />
              </button>
            </Tooltip>
            <OfflineMark className="spectra-rail-issue spectra-rail-issue-corner" />
            </div>
          ) : (
            <>
              <Link
                href={HOME_PATH}
                prefetch={false}
                aria-label="Spectra home"
                data-rail-brand
                onClick={(event) => pulseFrom(event.currentTarget, 1)}
                className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control pr-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
              >
                <span className="grid size-8 shrink-0 place-items-center">
                  <PrismLoader size={22} optics="dormant" interactive />
                </span>
                <span data-sidebar-expanded="" className="truncate font-[family-name:var(--font-display)] text-body font-semibold leading-none text-[var(--text-primary)]">
                  Spectra
                </span>
              </Link>
              <OfflineMark className="spectra-rail-arrive" />
              <IconButton icon="sidebar" label="Collapse the rail" size="compact" tooltipSide="bottom" onClick={toggle} />
            </>
          )}
        </div>

        <nav ref={railNavRef} aria-label="Main destinations" className="spectra-shell-nav relative flex flex-col gap-px px-2" onMouseLeave={settleMarker}>
          <span
            aria-hidden="true"
            className="spectra-shell-rail-marker"
            data-visible={marker.visible || undefined}
            style={{ height: marker.height, transform: `translateY(${marker.top}px)` }}
          />
          {destinationOrder.order.map((key, index) => {
            const destination = destinations.find((item) => item.key === key);
            if (!destination) return null;
            const previous = destinations.find((item) => item.key === destinationOrder.order[index - 1]);
            // The everyday pages and the tools run together; the admin pages sit under their label.
            const opensGroup = previous && previous.group !== destination.group && destination.group === "admin";
            const groupStart = opensGroup ? (
              !collapsed ? (
                <span key={`${key}-group`} data-sidebar-expanded="" className="spectra-rail-group-label">Admin</span>
              ) : (
                <span key={`${key}-group`} aria-hidden="true" className="spectra-rail-group-rule" />
              )
            ) : null;
            const current = active === destination.key;
            const itemClass = cn(
              "relative flex h-9 w-full items-center gap-2.5 rounded-control text-ui font-medium outline-none transition-colors duration-[var(--motion-fast)]",
              "focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]",
              collapsed ? "justify-center px-0" : "px-2.5",
              current ? "spectra-rail-current text-[var(--text-primary)]" : "text-[var(--text-secondary)] hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)]",
            );
            const body = (
              <>
                <Icon name={destination.glyph} size={18} animate={current} />
                {collapsed ? <span className="sr-only">{destination.label}</span> : <span data-sidebar-expanded="">{destination.label}</span>}
                {destination.key === "mail" && mail?.unread ? (
                  <span className="spectra-rail-count" data-collapsed={collapsed || undefined} aria-label={`${mail.unread} unread`}>
                    {collapsed ? null : mail.unread > 99 ? "99+" : mail.unread}
                  </span>
                ) : null}
              </>
            );
            const item = (
              <Tooltip key={destination.key} label={destination.label} side="right" disabled={!collapsed} className="flex w-full">
                <Link
                  {...destinationOrder.itemProps(destination.key)}
                  href={destination.href}
                  data-rail-item={destination.key}
                  // The page it opens grows out of it; the page already open stays as it is.
                  data-life-launch={current ? undefined : ""}
                  aria-current={current ? "page" : undefined}
                  onMouseEnter={(event) => placeMarker(event.currentTarget)}
                  onClick={(event) => {
                    pulseFrom(event.currentTarget);
                    goToDestination(event, destination.key, current, router.push);
                  }}
                  className={itemClass}
                >
                  {body}
                </Link>
              </Tooltip>
            );
            // A problem with Spectra for desktop sits on Devices, where it is fixed.
            const placed =
              destination.key === "devices" ? (
                <div key={destination.key} className="relative">
                  {item}
                  <DevicesIssueMark className={cn("spectra-rail-issue", collapsed && "spectra-rail-issue-corner")} />
                </div>
              ) : (
                item
              );
            return groupStart ? [<CodeRailLink key="code" collapsed={collapsed} />, groupStart, placed] : placed;
          })}
          {destinations.some((item) => item.group === "admin") ? null : <CodeRailLink collapsed={collapsed} />}
        </nav>

        {collapsed ? <div className="flex-1" /> : (
          <div className="spectra-thin-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-sidebar-recents="">
            <RailWork />
          </div>
        )}

        {collapsed ? null : (
          <div className="shrink-0 px-2 pb-1">
            <button
              type="button"
              aria-keyshortcuts="Control+K"
              onClick={() => spectraBus.emit("shell.openCommandBar", {})}
              {...commandTarget("work.search")}
              className="flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-ui font-medium text-[var(--text-secondary)] outline-none transition-colors duration-[var(--motion-fast)] hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
            >
              <Icon name="search" size={18} aria-hidden="true" />
              <span data-sidebar-expanded="" className="flex-1 text-left">Search</span>
              <kbd className="text-micro font-normal text-[var(--text-tertiary)]">Ctrl K</kbd>
            </button>
          </div>
        )}

        <div className={cn("shrink-0 border-t border-[var(--border-subtle)] py-2", collapsed ? "flex flex-col items-center gap-1 px-2" : "flex items-center gap-1 px-2")}>
          <div className={collapsed ? undefined : "min-w-0 flex-1"}>
            <AccountMenu identity={identity} collapsed={collapsed} onOpenElsewhere={onOpenElsewhere} seenBy={seenBy} />
          </div>
          {collapsed ? (
            <Tooltip label="Search" shortcut="Ctrl K" side="right">
              <button
                type="button"
                aria-label="Search"
                aria-keyshortcuts="Control+K"
                className="feedback-trigger"
                onClick={() => spectraBus.emit("shell.openCommandBar", {})}
                {...commandTarget("work.search")}
              >
                <Icon name="search" size={16} aria-hidden="true" />
              </button>
            </Tooltip>
          ) : (
            <Tooltip label="Settings" side="top">
              <Link href="/settings" data-rail-item="settings" aria-label="Settings" className="feedback-trigger" aria-current={pathname?.startsWith("/settings") ? "page" : undefined}>
                <Icon name="settings" size={16} aria-hidden="true" />
              </Link>
            </Tooltip>
          )}
          <NoticesBell notices={notices} side={collapsed ? "right" : "top"} />
          {collapsed ? (
            <Tooltip label="Settings" side="right">
              <Link href="/settings" aria-label="Settings" className="feedback-trigger" aria-current={pathname?.startsWith("/settings") ? "page" : undefined}>
                <Icon name="settings" size={16} aria-hidden="true" />
              </Link>
            </Tooltip>
          ) : null}
          <FeedbackButton collapsed={collapsed} />
        </div>
      </aside>
      {notices.panel}
    </>
  );
}
