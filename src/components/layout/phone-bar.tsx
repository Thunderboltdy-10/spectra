"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import { Icon, type IconName } from "@/components/icons";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { applyOrder } from "@/components/ui/use-drag-reorder";
import { byRailGroup, type RailDestination } from "@/features/spectra/app-map";
import { DevicesIssueMark } from "@/features/spectra/bridge/bridge-issues";
import { OfflineMark } from "@/features/spectra/bridge/product-offline-banner";
import { spectraBus } from "@/features/spectra/events";
import { useSpectraRouter } from "@/features/spectra/hooks/use-spectra-router";
import { useSpectraPreferences } from "@/features/spectra/settings/preference-store";
import { useLayoutProfile } from "@/features/spectra/shell/layout-profile";
import { noteWent, phoneTabRow, useKeyboardInset, useScene, useSteadyZoom } from "@/features/spectra/shell/phone";
import { AccountMenu } from "./account-menu";
import { FeedbackButton } from "./feedback-button";
import { activeRailDestination, PinnedWorks, pulseFrom, RailThreads } from "./rail";
import { goToDestination, NoticesBell, useRailDestinations, useRailNotices } from "./rail-parts";
import { RailRecentWorks } from "./rail-recent-works";

/*
 * The bar at the foot of a phone (SHELL.md, "On a phone"). The desk shows
 * under the page there, and on it stand three places, Spectra's mark between
 * them, and More, which holds the rest of the rail. The place that is open
 * hangs from the page as a tab of its paper. The first three are whatever the
 * person put first in their rail.
 */

const IN_BAR = 3;
const MORE = "more";

export function PhoneBar({ onOpenElsewhere, seenBy }: { onOpenElsewhere?: (path: string) => void; seenBy?: string }) {
  const { island } = useLayoutProfile();
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useSpectraRouter();
  const scene = useScene();
  const { preferences } = useSpectraPreferences();
  const { identity, destinations } = useRailDestinations();
  const notices = useRailNotices();
  const mail = useQuery(api.mail.unread, {});
  useKeyboardInset(true);
  useSteadyZoom(true);

  const [more, setMore] = useState(false);
  const closeMore = useCallback(() => setMore(false), []);
  // Going anywhere puts it away.
  useEffect(() => {
    setMore(false);
    noteWent();
  }, [pathname, search]);
  useEffect(() => spectraBus.on("shell.focusSidebarSearch", () => spectraBus.emit("threads.open", {})), []);

  const places = useMemo(
    () => byRailGroup(applyOrder(destinations, (destination) => destination.key, preferences.appearance.railOrder)).filter((destination) => destination.group !== "menu"),
    [destinations, preferences.appearance.railOrder],
  );
  // Without the island there is no mark in the middle, so its place goes to one more page.
  const standing = places.slice(0, island ? IN_BAR : IN_BAR + 1);
  const rest = places.slice(standing.length);
  const active = activeRailDestination(pathname);
  const current = standing.some((destination) => destination.key === active) ? active : MORE;
  const waiting = Boolean(notices.notifications.unreadCount || notices.needsYou?.count || (mail?.unread && rest.some((destination) => destination.key === "mail")));

  /* The tab of paper glides to the place that opens. */
  const barRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const measure = () => {
      const item = bar.querySelector<HTMLElement>("[data-current]");
      if (item?.offsetWidth) setTab({ left: item.offsetLeft, width: item.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [current, standing.length, scene]);

  const place = (destination: RailDestination) => {
    const here = active === destination.key;
    return (
      <Link
        key={destination.key}
        href={destination.href}
        className="phone-bar-item"
        data-current={here || undefined}
        aria-current={here ? "page" : undefined}
        onClick={(event) => {
          pulseFrom(event.currentTarget, 0.5);
          goToDestination(event, destination.key, here, router.push);
        }}
      >
        <Icon name={destination.glyph} size={22} animate={here} />
        <span>{destination.label}</span>
      </Link>
    );
  };

  return (
    <>
      <nav ref={barRef} aria-label="Main destinations" className="phone-bar" hidden={Boolean(scene)}>
        <div ref={phoneTabRow} className="phone-panel-tabs" />
        {tab ? <span aria-hidden className="phone-bar-tab" style={{ width: tab.width, translate: `${tab.left}px 0` }} /> : null}
        {standing.slice(0, 2).map(place)}
        {island ? <span aria-hidden className="phone-bar-seat" /> : null}
        {standing.slice(2).map(place)}
        <button type="button" className="phone-bar-item" data-current={current === MORE || undefined} aria-haspopup="dialog" aria-expanded={more} onClick={() => setMore(true)}>
          <span className="relative">
            <Icon name="more" size={22} />
            {waiting ? <span aria-hidden className="phone-bar-dot" /> : null}
          </span>
          <span>More</span>
          {waiting ? <span className="sr-only">, something new</span> : null}
        </button>
      </nav>

      <BottomSheet open={more} onOpenChange={setMore} label="More" className="phone-more">
        <div className="flex shrink-0 items-center gap-1 px-3 pb-2">
          <div className="min-w-0 flex-1">
            <AccountMenu identity={identity} collapsed={false} onOpenElsewhere={onOpenElsewhere} seenBy={seenBy} />
          </div>
          <OfflineMark className="spectra-rail-arrive" />
          <span onClick={closeMore}>
            <NoticesBell notices={notices} side="bottom" />
          </span>
          <Link href="/settings" aria-label="Settings" className="feedback-trigger" onClick={closeMore}>
            <Icon name="settings" size={20} aria-hidden="true" />
          </Link>
        </div>
        <div
          className="spectra-thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4"
          // Every row here leads somewhere else, so pressing one puts this away.
          onClick={(event) => (event.target as Element).closest("a, button") && closeMore()}
        >
          <MoreRow icon="search" label="Search" onClick={() => spectraBus.emit("shell.openCommandBar", {})} />
          {rest.length ? (
            <nav aria-label="More destinations" className="phone-more-places">
              {rest.map((destination) => (
                <Link
                  key={destination.key}
                  href={destination.href}
                  aria-current={active === destination.key ? "page" : undefined}
                  className="phone-more-row"
                  onClick={(event) => goToDestination(event, destination.key, active === destination.key, router.push)}
                >
                  <Icon name={destination.glyph} size={20} animate={active === destination.key} />
                  <span className="min-w-0 flex-1 truncate">{destination.label}</span>
                  {destination.key === "mail" && mail?.unread ? <span className="spectra-rail-count" aria-label={`${mail.unread} unread`}>{mail.unread > 99 ? "99+" : mail.unread}</span> : null}
                  {destination.key === "devices" ? <DevicesIssueMark className="spectra-rail-issue" /> : null}
                </Link>
              ))}
            </nav>
          ) : null}
          <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
            <RailRecentWorks />
            <RailThreads />
            <PinnedWorks />
          </div>
          <div className="mt-3 border-t border-[var(--border-subtle)] pt-2">
            <MoreRow icon="reply" label="Send feedback" onClick={() => spectraBus.emit("feedback.open", {})} />
          </div>
        </div>
      </BottomSheet>
      <FeedbackButton formOnly />
      {notices.panel}
    </>
  );
}

function MoreRow({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" className="phone-more-row" onClick={onClick}>
      <Icon name={icon} size={20} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}
