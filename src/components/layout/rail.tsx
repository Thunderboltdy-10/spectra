"use client";

import { spectraObjectKey, useSpectraContextStore } from "@/stores/spectra-context-store";
import { pagePlace } from "@/features/spectra/components/page-sides";
import { openWorkInSide, sideClick } from "@/features/spectra/components/side-open";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { presentNode } from "@/features/spectra/artifacts/presentation";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import type { AdministrationIdentity } from "@/features/spectra/administration/api";
import { readIdentity } from "@/features/spectra/administration/identity";
import { byRailGroup, RAIL_DESTINATIONS, railFor } from "@/features/spectra/app-map";
import { formatRelativeTime } from "@/features/spectra/components/spectra-view-model";
import { useWorkspaceCatalog } from "@/features/spectra/data/use-catalog-pages";
import { getSpectraThreads, keptSpectraThreads, type SpectraSchoolMessage, type SpectraThread } from "@/features/spectra/data/api";
import { threadClick } from "@/features/spectra/components/side-open";
import { spectraBus } from "@/features/spectra/events";
import { commandTarget } from "@/components/ui/spectra-targets";
import { useSpectraRouter } from "@/features/spectra/hooks/use-spectra-router";
import { life } from "@/features/spectra/life/life";
import { useLifeEntrance } from "@/features/spectra/life/use-life";
import { isActiveRunStatus, useRunTabs } from "@/features/spectra/island/run-tabs";
import { useTreeQuickView } from "@/features/spectra/organization/tree-client";
import { useSpectraPreferences } from "@/features/spectra/settings/preference-store";
import { applyOrder, useDragReorder } from "@/components/ui/use-drag-reorder";
import { RailRecentWorks } from "./rail-recent-works";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { threadName } from "@/features/spectra/threads/threads-model";
import { cn } from "@/lib/utils";
import { AccountMenu } from "./account-menu";
import { FeedbackButton } from "./feedback-button";
import { MessageLetter } from "./message-letter";
import { reviewShareInvitations, SHARE_INVITATIONS_HREF, type ShellNotification } from "./shell-notifications";
import { useShellNotifications } from "./use-shell-notifications";
import { NeedsYouRow, needsYouCountWords, useNeedsYou, type NeedsYouList } from "@/features/spectra/sync/needs-you";
import { WorkingMark } from "@/components/ui/skeleton";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { DevicesIssueMark } from "@/features/spectra/bridge/bridge-issues";
import { OfflineMark } from "@/features/spectra/bridge/product-offline-banner";
import { HOME_PATH, threadHref } from "@/features/spectra/chat/home-routes";
import { cancelPrefetchOnRest, prefetchOnRest } from "@/features/spectra/data/thread-cache";

/*
 * The rail (SHELL.md, "The rail"): the prism and the name as the way home,
 * the destinations, recent threads, a few pinned works, and one account
 * row. Collapsed, the prism itself opens it again. It is 232 px wide, or 56 px of icons when collapsed — by the
 * user, by a crowded page, or below 1024 px. Its width is one CSS variable,
 * `--spectra-rail-width`, so the stage and the island follow it exactly.
 */

export const RAIL_WIDTH = 232;
export const RAIL_COLLAPSED_WIDTH = 56;
const NARROW = "(max-width: 1023px)";
/** Phones: the rail leaves the screen and opens over the page (spectra-field.css). */
const PHONE = "(max-width: 639px)";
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
const PINNED_LIMIT = 6;
const THREAD_LIMIT = 8;

export type { RailDestination } from "@/features/spectra/app-map";
export { RAIL_DESTINATIONS };

/** The destinations this person can open: the admin pages only for those who hold them. */
const IDENTITY_RETRY_MS = 12_000;

const ROLES_KEY = "spectra:rail-roles";
type RailRoles = { schoolAdmin: boolean; operator: boolean };

/** The admin rows the rail drew last time in this tab, so they are there from the first frame instead of popping in. */
function rememberedRoles(): RailRoles {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(ROLES_KEY) ?? "null") as RailRoles | null;
    if (saved) return { schoolAdmin: saved.schoolAdmin === true, operator: saved.operator === true };
  } catch {}
  return { schoolAdmin: false, operator: false };
}

function destinationsFor(identity: AdministrationIdentity | null | undefined, remembered: RailRoles | null) {
  if (identity === undefined) return railFor(remembered ?? { schoolAdmin: false, operator: false });
  const roles = { schoolAdmin: identity?.membership?.role === "school_admin", operator: identity?.account.platformOperator === true };
  try {
    window.sessionStorage.setItem(ROLES_KEY, JSON.stringify(roles));
  } catch {}
  return railFor(roles);
}

/** Which destination is current. Threads have their own section below the destinations. */
export function activeRailDestination(pathname: string): string | null {
  return RAIL_DESTINATIONS.find(({ routes, exact }) => routes.some((route) => pathname === route || (!exact && pathname.startsWith(`${route}/`))))?.key ?? null;
}

function pulseFrom(element: Element, strength = 0.7) {
  if (!life.on) return;
  const r = element.getBoundingClientRect();
  life.pulse(r.left + r.width / 2, r.top + r.height / 2, strength);
}

export function Rail() {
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
    setPreferred(window.localStorage.getItem(STORAGE_KEY) === "true");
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
  }, []);
  useEffect(
    () =>
      spectraBus.on("shell.sidebarCrowd", ({ crowded: next }) => {
        setCrowded(next);
        if (!next) setOverride(false);
      }),
    [],
  );
  const collapsed = preferred || ((crowded || narrow) && !override);
  // On a phone the open rail lies over the page; going somewhere puts it away.
  useEffect(() => {
    if (window.matchMedia?.(PHONE).matches) setOverride(false);
  }, [pathname]);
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

  // Undefined while it is on its way: the account row waits as a skeleton, never a made-up name.
  const [identity, setIdentity] = useState<AdministrationIdentity | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let known = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      clearTimeout(retry);
      void readIdentity()
        .then((value) => {
          if (!live) return;
          known = true;
          setIdentity(value);
        })
        // Not reached yet: it tries again, and fills in the name once it can.
        .catch(() => {
          if (live) retry = setTimeout(load, IDENTITY_RETRY_MS);
        });
    };
    const again = () => {
      if (!known) load();
    };
    load();
    window.addEventListener("online", again);
    window.addEventListener("focus", again);
    return () => {
      live = false;
      clearTimeout(retry);
      window.removeEventListener("online", again);
      window.removeEventListener("focus", again);
    };
  }, []);

  const notifications = useShellNotifications();
  // Needs you sits behind the bell, above the notifications (01-map.md).
  const needsYou = useNeedsYou(5);
  const mail = useQuery(api.mail.unread, {});
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [reading, setReading] = useState<SpectraSchoolMessage | null>(null);
  const openNotification = useCallback(
    (item: ShellNotification) => {
      if (item.kind === "message" || item.kind === "feedback") setReading(item.message ?? null);
      else if (item.kind === "share") reviewShareInvitations(router);
      else if (item.href || !openWorkInSide(item.artifactId)) router.push(item.href ?? `/library/${encodeURIComponent(item.artifactId)}`);
      void notifications.markRead(item);
    },
    [notifications, router],
  );
  // A notification opened from the island acts as it would from the list.
  const chooseRef = useRef({ items: notifications.items, open: openNotification });
  chooseRef.current = { items: notifications.items, open: openNotification };
  useEffect(
    () =>
      spectraBus.on("notifications.choose", ({ id }) => {
        const item = chooseRef.current.items.find((candidate) => candidate.id === id);
        if (item) chooseRef.current.open(item);
      }),
    [],
  );
  useEffect(() => setNotificationsOpen(false), [pathname]);
  const refreshNotifications = useRef(notifications.refresh);
  refreshNotifications.current = notifications.refresh;
  useEffect(
    () =>
      spectraBus.on("notifications.open", () => {
        setNotificationsOpen(true);
        void refreshNotifications.current();
      }),
    [],
  );

  /* The marker glides to whatever the pointer is over, and home again. */
  const navRef = useRef<HTMLElement>(null);
  const [marker, setMarker] = useState({ top: 0, height: 20, visible: false });
  // Read before the first paint, after hydration, so the server's rail and the first client rail agree.
  const [remembered, setRemembered] = useState<RailRoles | null>(null);
  useLayoutEffect(() => setRemembered(rememberedRoles()), []);
  const destinations = useMemo(() => destinationsFor(identity, remembered), [identity, remembered]);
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
                    // Over an artifact's tab, it is the Library's own page that comes back.
                    const { openObjects, activeOpenObjectKey, tilesIsolated } = useSpectraContextStore.getState();
                    const overTab =
                      destination.key === "library" &&
                      current &&
                      (tilesIsolated || openObjects.some((row) => row.presentation === "tab" && spectraObjectKey(row) === activeOpenObjectKey));
                    if (overTab && !event.metaKey && !event.ctrlKey && !event.shiftKey && spectraBus.command("library.showTab", {})) {
                      event.preventDefault();
                      return;
                    }
                    // A page opens where it was left; pressed again, at its start.
                    // The Library's start is a page of the shell, not only its address.
                    if (
                      destination.key === "library" &&
                      current &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      spectraBus.command("navigation.home", {})
                    ) {
                      event.preventDefault();
                      return;
                    }
                    const place = current ? null : pagePlace(destination.key);
                    if (place && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
                      event.preventDefault();
                      router.push(place);
                    }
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
            return groupStart ? [groupStart, placed] : placed;
          })}
        </nav>

        {collapsed ? <div className="flex-1" /> : (
          <div className="spectra-thin-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-sidebar-recents="">
            <RailRecentWorks />
            <RailThreads />
            <PinnedWorks />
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
            <AccountMenu identity={identity} collapsed={collapsed} />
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
          <Tooltip label="Notifications" side={collapsed ? "right" : "top"}>
            <button
              type="button"
              aria-label={[
                "Notifications",
                needsYou?.count ? needsYouCountWords(needsYou) : null,
                notifications.unreadCount ? `${notifications.unreadCount} unread` : null,
              ].filter(Boolean).join(", ")}
              aria-expanded={notificationsOpen}
              data-notifications-bell=""
              className="feedback-trigger relative"
              onClick={() => {
                // Pressed again while open, it puts the panel away.
                if (notificationsOpen) return setNotificationsOpen(false);
                setNotificationsOpen(true);
                void notifications.refresh();
              }}
            >
              <Icon name="bell" size={16} aria-hidden="true" />
              {notifications.unreadCount || needsYou?.count ? (
                <span aria-hidden className="absolute right-1 top-1 size-2 rounded-full bg-[var(--brand-primary)] ring-2 ring-[var(--bg-desk)]" />
              ) : null}
            </button>
          </Tooltip>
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
      {/* Phones only (spectra-field.css): the rail is off the screen until this opens it, and a tap beside it puts it away. */}
      {collapsed ? (
        <button type="button" aria-label="Show navigation" className="spectra-rail-phone-opener" onClick={toggle}>
          <Icon name="sidebar" size={18} />
        </button>
      ) : (
        <button type="button" aria-label="Hide navigation" tabIndex={-1} className="spectra-rail-phone-scrim" onClick={toggle} />
      )}
      {notificationsOpen ? (
        <NotificationsPanel
          needsYou={needsYou}
          items={notifications.items}
          loading={notifications.loading}
          unreadCount={notifications.unreadCount}
          onMarkAllRead={() => void notifications.markAllRead()}
          onRestore={notifications.restore}
          onChoose={(item) => {
            setNotificationsOpen(false);
            openNotification(item);
          }}
          onClose={() => setNotificationsOpen(false)}
        />
      ) : null}
      <MessageLetter message={reading} onClose={() => setReading(null)} />
    </>
  );
}

/**
 * The threads a student comes back to (SHELL.md, "Threads"): the ones Spectra
 * is still moving come first, carrying its light, then the most recent. Each
 * opens as its own page; the + starts a new one right where the student is.
 */
function RailThreads() {
  const tabs = useRunTabs();
  const [threads, setThreads] = useState<SpectraThread[] | null>(null);
  useEffect(() => {
    let live = true;
    const active = (rows: SpectraThread[]) => rows.filter((thread) => thread.status === "active");
    // The list as last read shows at once; the fresh one replaces it.
    const kept = keptSpectraThreads({ brief: true });
    if (kept) setThreads(active(kept.threads));
    const load = () =>
      void getSpectraThreads({ brief: true })
        .then(({ threads: rows }) => live && setThreads(active(rows)))
        .catch(() => live && setThreads((current) => current ?? []));
    load();
    const off = spectraBus.on("threads.changed", load);
    const offNamed = spectraBus.on("thread.named", ({ threadId, title }) =>
      setThreads((current) => current?.map((thread) => (thread._id === threadId ? { ...thread, title } : thread)) ?? null),
    );
    return () => {
      live = false;
      offNamed();
      off();
    };
  }, []);
  const moving = useMemo(() => new Set(tabs.filter((tab) => isActiveRunStatus(tab.run.status)).map((tab) => tab.threadId)), [tabs]);
  const placeOf = useThreadPlaces();
  const shown = useMemo(
    () => [...(threads ?? [])].sort((a, b) => Number(moving.has(b._id)) - Number(moving.has(a._id))).slice(0, THREAD_LIMIT),
    [moving, threads],
  );

  return (
    <section aria-label="Threads">
      <div className="flex h-7 items-center gap-1 pl-2.5 pr-1">
        <Link
          href={HOME_PATH}
          prefetch={false}
          className="min-w-0 flex-1 truncate text-micro font-medium text-[var(--text-tertiary)] outline-none transition-colors hover:text-[var(--text-primary)] focus-visible:text-[var(--text-primary)]"
        >
          Threads
        </Link>
        <Tooltip label="Search threads" side="right">
          <button
            type="button"
            aria-label="Search threads"
            onClick={() => spectraBus.emit("threads.open", {})}
            className="grid size-6 place-items-center rounded-chip text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
          >
            <Icon name="search" size={13} />
          </button>
        </Tooltip>
        <Tooltip label="New thread" shortcut="Ctrl Shift N" side="right">
          <button
            type="button"
            aria-label="New thread"
            onClick={(event) => {
              pulseFrom(event.currentTarget, 0.6);
              spectraBus.emit("island.compose", { fresh: true });
            }}
            className="grid size-6 place-items-center rounded-chip text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
          >
            <Icon name="add" size={14} />
          </button>
        </Tooltip>
      </div>
      {threads === null ? (
        <ul aria-hidden className="space-y-px">
          {Array.from({ length: 4 }, (_, index) => (
            <li key={index} className="flex h-8 items-center gap-2.5 px-2.5">
              <span className="grid size-4 place-items-center">
                <span className="size-1.5 rounded-full bg-[var(--bg-tertiary)]" />
              </span>
              <span className="h-2.5 animate-pulse rounded-full bg-[var(--bg-tertiary)]" style={{ width: `${55 + ((index * 19) % 35)}%` }} />
            </li>
          ))}
        </ul>
      ) : shown.length ? (
        <ul className="space-y-px">
          {shown.map((thread) => {
            const place = placeOf(thread);
            const name = threadName(thread);
            return (
            <li key={thread._id}>
              <Link
                href={threadHref(thread._id)}
                prefetch={false}
                onPointerEnter={() => prefetchOnRest(thread._id)}
                onPointerLeave={cancelPrefetchOnRest}
                onFocus={() => prefetchOnRest(thread._id)}
                onClick={threadClick(thread)}
                title={`${name}${place ? `, in ${place.title}` : ""}, ${formatRelativeTime(thread.lastMessageAt ?? thread.updatedAt)}`}
                className="flex h-8 w-full items-center gap-2.5 rounded-control px-2.5 text-caption text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
              >
                <span className="grid size-4 shrink-0 place-items-center">
                  {moving.has(thread._id) ? (
                    <WorkingMark />
                  ) : (
                    <span
                      aria-hidden
                      className="spectra-rail-thread-mark"
                      style={place ? ({ "--thread-ink": place.ink } as CSSProperties) : undefined}
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">{name}</span>
              </Link>
            </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-2.5 py-1 text-caption leading-5 text-[var(--text-tertiary)]">Threads you start appear here.</p>
      )}
    </section>
  );
}

/**
 * The workspace a thread was started in, by its title and ink: a class's in
 * the colour School gives it, any other in its own. A thread from no
 * workspace has none, and keeps the thread colour.
 */
function useThreadPlaces() {
  const workspaces = useWorkspaceCatalog().items;
  const book = useClassBook();
  return useCallback(
    (thread: SpectraThread) => {
      const workspace = thread.workspaceId ? workspaces.find((item) => item._id === thread.workspaceId) : undefined;
      if (!workspace) return null;
      const ink = book.named(workspace.title)?.ink ?? workspace.color?.trim();
      return ink ? { title: workspace.title, ink } : null;
    },
    [book, workspaces],
  );
}

/** A few pinned works, opened where the page can hold them (the Side), else in the Library. */
function PinnedWorks() {
  const router = useSpectraRouter();
  const { nodes } = useTreeQuickView("favorites", ["work"]);
  const pinned = nodes.filter((node) => node.sourceId).slice(0, PINNED_LIMIT);
  return (
    <>
      {pinned.length ? (
        <section aria-label="Pinned" className="mt-4">
          <h2 className="px-2.5 pb-1 text-micro font-semibold text-[var(--text-tertiary)]">Pinned</h2>
          <ul className="space-y-px">
            {pinned.map((node) => (
              <li key={node.nodeId}>
                <button
                  type="button"
                  data-life-launch=""
                  onClick={(event) => {
                    pulseFrom(event.currentTarget, 0.5);
                    const handled = spectraBus.command("work.open", { workId: node.sourceId!, surface: "panel" });
                    if (!handled) router.push(`/library/${encodeURIComponent(node.sourceId!)}`);
                  }}
                  title={`${node.name} · ${formatRelativeTime(node.activityAt)}`}
                  className="flex h-8 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-caption text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
                >
                  <Icon name={presentNode(node.typeKey, node.source?.title ?? node.name, node.source?.nativeFormat).glyph} size={16} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{node.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/**
 * A notice with its own Restore. The press shows at once (a turning mark),
 * and the row lights up as the work lands back in the Library before the
 * notice leaves the list.
 */
function RestorableNotice({ item, onRestore, children }: { item: ShellNotification; onRestore: (item: ShellNotification) => Promise<void>; children: ReactNode }) {
  const [state, setState] = useState<"idle" | "working" | "done" | "failed">("idle");
  const restore = async () => {
    setState("working");
    try {
      await onRestore(item);
      setState("done");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="rail-notice flex w-full items-start gap-2 rounded-control px-2.5 py-2 hover:bg-[var(--bg-hover)]" data-restored={state === "done" || undefined} data-source-delete>
      {children}
      <button
        type="button"
        onClick={() => void restore()}
        disabled={state === "working" || state === "done"}
        aria-live="polite"
        className={cn(
          "inline-flex h-7 shrink-0 items-center gap-1 rounded-chip border px-2.5 text-micro font-medium transition-colors",
          state === "done"
            ? "border-transparent text-[var(--brand-primary)]"
            : "border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]",
        )}
      >
        {state === "working" ? <WorkingMark className="size-3" /> : <Icon name={state === "done" ? "check" : "undo"} size={12} />}
        {state === "done" ? "Restored" : state === "failed" ? "Try again" : "Restore"}
      </button>
    </div>
  );
}

const NOTIFICATION_MARK: Record<ShellNotification["kind"], IconName> = {
  comment: "conversations",
  planner: "task",
  timetable: "calendar",
  share: "share",
  sharing: "people",
  message: "mail",
  "source-delete": "trash",
  feedback: "reply",
};

function NotificationHeading({ children }: { children: ReactNode }) {
  return <p className="px-2.5 pb-0.5 pt-2 text-micro font-semibold text-[var(--text-tertiary)] first:pt-1">{children}</p>;
}

function NotificationRow({ item, onChoose, onRestore }: { item: ShellNotification; onChoose: (item: ShellNotification) => void; onRestore: (item: ShellNotification) => Promise<void> }) {
  const unread = !item.readAt && item.kind !== "share" && item.kind !== "sharing";
  const face = (
    <>
      <Icon name={NOTIFICATION_MARK[item.kind]} size={15} className="mt-px shrink-0 text-[var(--text-tertiary)]" />
      <span className="min-w-0 flex-1">
        <strong className="block truncate text-micro font-semibold">{item.title}</strong>
        <span className="mt-0.5 line-clamp-2 block text-micro leading-3.5 text-[var(--text-secondary)]">{item.detail}</span>
      </span>
      {unread ? <i className="mt-1 size-1.5 shrink-0 rounded-full bg-[var(--brand-primary)]" /> : null}
    </>
  );
  const row = "flex w-full gap-2.5 rounded-control px-2.5 py-2 text-left hover:bg-[var(--bg-hover)]";
  // Deleted at its source: Restore sits on the row, so putting it back is one click.
  if (item.restorable)
    return (
      <RestorableNotice item={item} onRestore={onRestore}>
        <Link href={item.href ?? `/library/${encodeURIComponent(item.artifactId)}`} prefetch={false} onClick={() => onChoose(item)} className="flex min-w-0 flex-1 gap-2.5">
          {face}
        </Link>
      </RestorableNotice>
    );
  // A message, or a reply to feedback, opens where it is read, not on a page of its own.
  if (item.kind === "message" || item.kind === "feedback")
    return (
      <button type="button" onClick={() => onChoose(item)} className={row}>
        {face}
      </button>
    );
  return (
    <Link href={item.href ?? `/library/${encodeURIComponent(item.artifactId)}`} prefetch={false} onClick={sideClick(() => onChoose(item))} className={row}>
      {face}
    </Link>
  );
}

function NotificationsPanel({
  needsYou,
  items,
  loading,
  unreadCount,
  onMarkAllRead,
  onRestore,
  onChoose,
  onClose,
}: {
  needsYou: NeedsYouList | undefined;
  items: ShellNotification[];
  loading: boolean;
  unreadCount: number;
  onMarkAllRead: () => void;
  onRestore: (item: ShellNotification) => Promise<void>;
  onChoose: (item: ShellNotification) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useLifeEntrance(panelRef);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && !panelRef.current?.contains(target) && !target.closest("[data-account-row], [role='menu'], [data-notifications-bell]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [onClose]);
  // Unread first, then the rest; each row says by its mark what kind it is.
  const shown = items.slice(0, 30);
  const groups = [
    { label: "New", items: shown.filter((item) => !item.readAt && item.kind !== "share" && item.kind !== "sharing") },
    { label: needsYou?.count || shown.some((item) => !item.readAt && item.kind !== "share" && item.kind !== "sharing") ? "Earlier" : "Recent", items: shown.filter((item) => item.readAt || item.kind === "share" || item.kind === "sharing") },
  ].filter((group) => group.items.length);
  return (
    <section
      ref={panelRef}
      aria-label="Notifications"
      // Anchored beside the bell at the rail's foot, opening upward and never taller than the window.
      className="fixed bottom-3 left-[calc(var(--spectra-rail-width,232px)+8px)] z-panel flex max-h-[calc(100dvh-24px)] w-[340px] flex-col overflow-hidden rounded-card border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-[var(--shadow-lg)]"
    >
      <header className="flex items-center gap-2 border-b border-[var(--border-subtle)] py-2 pl-4 pr-2">
        <strong data-panel-title className="min-w-0 flex-1 text-caption">
          Notifications
        </strong>
        <button
          type="button"
          disabled={!unreadCount}
          onClick={onMarkAllRead}
          className="flex h-7 items-center gap-1 rounded-chip px-2 text-micro text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
        >
          <Icon name="check" size={14} />
          Mark read
        </button>
        <IconButton icon="close" label="Close" size="compact" shortcut="Esc" onClick={onClose} />
      </header>
      <div className="spectra-thin-scrollbar max-h-[480px] min-h-0 flex-1 overflow-y-auto p-1.5">
        {needsYou?.count ? (
          <section aria-label="Needs you" data-needs-you-bell>
            <NotificationHeading>Needs you</NotificationHeading>
            <ul>
              {needsYou.entries.map((entry) => (
                <NeedsYouRow key={entry.id} entry={entry} onChoose={onClose} />
              ))}
            </ul>
          </section>
        ) : null}
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <NotificationHeading>{group.label}</NotificationHeading>
            {group.items.map((item) => (
              <NotificationRow key={`${item.kind}:${item.id}`} item={item} onChoose={onChoose} onRestore={onRestore} />
            ))}
          </section>
        ))}
        {!items.length && !loading && !needsYou?.count ? (
          <div className="px-6 py-8 text-center">
            <p className="text-caption font-semibold">You are all caught up.</p>
            <p className="mt-1 text-micro leading-4 text-[var(--text-tertiary)]">Replies to your feedback, messages from your school, shares and reminders arrive here.</p>
          </div>
        ) : null}
      </div>
      <footer className="flex items-center gap-1 border-t border-[var(--border-subtle)] px-1.5 py-1.5">
        <Link href={SHARE_INVITATIONS_HREF} prefetch={false} onClick={onClose} className="flex h-7 items-center gap-1.5 rounded-chip px-2 text-micro text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
          <Icon name="people" size={14} />
          Shared with you
        </Link>
        <button
          type="button"
          onClick={() => {
            onClose();
            spectraBus.emit("feedback.open", {});
          }}
          className="ml-auto flex h-7 items-center gap-1.5 rounded-chip px-2 text-micro text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Icon name="reply" size={14} />
          Send feedback
        </button>
      </footer>
    </section>
  );
}
