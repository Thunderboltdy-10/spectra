"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import { WorkingMark } from "@/components/ui/skeleton";
import type { AdministrationIdentity } from "@/features/spectra/administration/api";
import { readIdentity } from "@/features/spectra/administration/identity";
import { railFor } from "@/features/spectra/app-map";
import { pagePlace } from "@/features/spectra/components/page-sides";
import { openWorkInSide, sideClick } from "@/features/spectra/components/side-open";
import type { SpectraSchoolMessage } from "@/features/spectra/data/api";
import { spectraBus } from "@/features/spectra/events";
import { useSpectraRouter } from "@/features/spectra/hooks/use-spectra-router";
import { useLifeEntrance } from "@/features/spectra/life/use-life";
import { artifactIdFromSpectraLocation } from "@/features/spectra/pages/shell-location";
import { isPhone, usePhone } from "@/features/spectra/shell/phone";
import { NeedsYouRow, needsYouCountWords, useNeedsYou, type NeedsYouList } from "@/features/spectra/sync/needs-you";
import { cn } from "@/lib/utils";
import { spectraObjectKey, useSpectraContextStore } from "@/stores/spectra-context-store";
import { syncRetryDelayMs } from "../../../shared/sync-retry-policy";
import { MessageLetter } from "./message-letter";
import { reviewShareInvitations, SHARE_INVITATIONS_HREF, type ShellNotification } from "./shell-notifications";
import { useShellNotifications } from "./use-shell-notifications";

/*
 * What the rail holds: who the person is and where they can go, and what is
 * waiting for them. Drawn by rail.tsx.
 */

/** Soon at first, then up to five minutes apart: every open tab asks. */
const identityRetryIn = (tries: number) => syncRetryDelayMs(tries, "identity", 5 * 60_000, 12_000);
/** The destinations this person can open: the admin pages only for those who hold them. */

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

/** The person, and the destinations they can open. */
export function useRailDestinations() {
  // Undefined while it is on its way: the account row waits as a skeleton, never a made-up name.
  const [identity, setIdentity] = useState<AdministrationIdentity | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let known = false;
    let tries = 0;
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
          if (live) retry = setTimeout(load, identityRetryIn(++tries));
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

  // Read before the first paint, after hydration, so the server's rail and the first client rail agree.
  const [remembered, setRemembered] = useState<RailRoles | null>(null);
  useLayoutEffect(() => setRemembered(rememberedRoles()), []);
  const destinations = useMemo(() => destinationsFor(identity, remembered), [identity, remembered]);
  return { identity, destinations };
}

function fillsScreen(place: string) {
  const [pathname, search = ""] = place.split("?");
  return Boolean(artifactIdFromSpectraLocation(pathname, search) || new URLSearchParams(search).get("threadId"));
}

/**
 * Pressing a destination: a page opens where it was left, and pressed again it
 * goes to its start. The Library's start is a page of the shell, not only its
 * address. A press the browser reads as "in a new tab" is left to it.
 */
export function goToDestination(event: MouseEvent, key: string, current: boolean, go: (path: string) => void) {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (key === "library" && current) {
    // Over an artifact's tab, it is the Library's own page that comes back.
    const { openObjects, activeOpenObjectKey, tilesIsolated } = useSpectraContextStore.getState();
    const overTab = tilesIsolated || openObjects.some((row) => row.presentation === "tab" && spectraObjectKey(row) === activeOpenObjectKey);
    if ((overTab && spectraBus.command("library.showTab", {})) || spectraBus.command("navigation.home", {})) {
      event.preventDefault();
      return;
    }
  }
  const place = current ? null : pagePlace(key);
  // On a phone an artifact or a thread fills the screen, and Back is the way to it: the bar leads to pages.
  if (place && !(isPhone() && fillsScreen(place))) {
    event.preventDefault();
    go(place);
  }
}

/** What is waiting for the person: the bell's state, and the panel it opens. */
export function useRailNotices() {
  const pathname = usePathname();
  const router = useSpectraRouter();
  const notifications = useShellNotifications();
  // Needs you sits behind the bell, above the notifications (01-map.md).
  const needsYou = useNeedsYou(5);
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

  const panel = (
    <>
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
  return { notifications, needsYou, open: notificationsOpen, setOpen: setNotificationsOpen, panel };
}

export function NoticesBell({ notices: { notifications, needsYou, open: notificationsOpen, setOpen: setNotificationsOpen }, side }: { notices: ReturnType<typeof useRailNotices>; side: "top" | "bottom" | "right" }) {
  return (
          <Tooltip label="Notifications" side={side}>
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
        <strong className="line-clamp-2 text-micro leading-3.5 font-semibold">{item.title}</strong>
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
  const phone = usePhone();
  const panelRef = useRef<HTMLElement>(null);
  useLifeEntrance(panelRef);
  useEffect(() => {
    if (phone) return;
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
  }, [onClose, phone]);
  // Unread first, then the rest; each row says by its mark what kind it is.
  const shown = items.slice(0, 30);
  const groups = [
    { label: "New", items: shown.filter((item) => !item.readAt && item.kind !== "share" && item.kind !== "sharing") },
    { label: needsYou?.count || shown.some((item) => !item.readAt && item.kind !== "share" && item.kind !== "sharing") ? "Earlier" : "Recent", items: shown.filter((item) => item.readAt || item.kind === "share" || item.kind === "sharing") },
  ].filter((group) => group.items.length);
  const contents = (
    <>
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
    </>
  );
  if (phone)
    return (
      <BottomSheet open label="Notifications" onOpenChange={(open) => !open && onClose()}>
        {contents}
      </BottomSheet>
    );
  return (
    <section
      ref={panelRef}
      aria-label="Notifications"
      // Anchored beside the bell at the rail's foot, opening upward and never taller than the window.
      data-notices-panel=""
      className="fixed bottom-3 left-[calc(var(--spectra-rail-width,232px)+8px)] z-panel flex max-h-[calc(100dvh-24px)] w-[340px] flex-col overflow-hidden rounded-card border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-[var(--shadow-lg)]"
    >
      {contents}
    </section>
  );
}
