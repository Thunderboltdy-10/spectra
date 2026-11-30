"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { Icon, type IconName } from "@/components/icons";
import type { BarCommand } from "@/components/ui/adaptive-bar";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { SearchField } from "@/components/ui/search-field";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { EnvelopeWire, MailboxWire } from "../../../../../convex/mail";
import { replySubject } from "@/lib/connectors/mail-format";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import { requestSpectra } from "../../data/request";
import { LayerGroup } from "../../calendar/ui/calendar-sidebar";
import { connectHref, hereForReturn } from "../../connectors/cloud-links";
import { cleanEmail } from "../clean-email";
import { boxInk } from "../ink";
import { listFolders, listMessages, moveMessage, searchMessages, setRead, type ListFilter, type MailFolder, type MailMessage, type MailSummary } from "../outlook";
import { addRecipients, fromDomain, recipientLabel, replyRecipients, schoolDomain, type Recipient } from "../recipients";
import { SNIPPET_CHARS, SORT_BATCH } from "../sorting";
import { listTime, sendLabel } from "../when-words";
import { MailCompose, plainWords } from "./mail-compose";
import { EmailFrame, MailReader, initialOf, type ReaderAction } from "./mail-reader";
import { MailSettings } from "./mail-settings";

/*
 * Mail (docs/workspace/05-mail.md): every inbox in one place. Outlook is read
 * straight from Microsoft by this page; Gmail sends only, for now. Spectra's
 * own folders hold the emails written here: Drafts, Scheduled, and Sent from
 * Spectra for 30 days.
 */

type Place =
  | { kind: "all" }
  | { kind: "folder"; connectionId: string; folderId: string; name: string }
  | { kind: "spectra"; folder: "drafts" | "scheduled" | "sent" };

type Chip = "unread" | "attachments" | "school" | "people" | "needs";

type Open = { kind: "mail"; id: string; connectionId: string } | { kind: "compose"; id: Id<"emailEnvelopes"> } | { kind: "sent"; id: Id<"emailEnvelopes"> } | null;

type Listing = { items: MailSummary[]; next: Record<string, string | null>; loading: boolean; error: string | null };

const POLL_MS = 120_000;
const LEAVE_MS = 320;
const SPECTRA_FOLDERS = [
  { folder: "drafts", name: "Drafts", icon: "edit" },
  { folder: "scheduled", name: "Scheduled", icon: "clock" },
  { folder: "sent", name: "Sent from Spectra", icon: "send" },
] as const satisfies readonly { folder: "drafts" | "scheduled" | "sent"; name: string; icon: IconName }[];

const FOLDER_ICON: Record<string, IconName> = {
  inbox: "inbox",
  sentitems: "send",
  drafts: "edit",
  archive: "archive",
  junkemail: "problem",
  deleteditems: "trash",
};

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^[A-Z_]+:\s*/, "").replace(/^Uncaught Error:\s*/, "");

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A new email starts with the account's signature under an empty line. */
const signatureHtml = (box: MailboxWire | undefined) => (box?.signature.trim() ? `<p></p><p>${escapeHtml(box.signature.trim()).replace(/\n/g, "<br>")}</p>` : "");

const samePlace = (a: Place, b: Place) =>
  a.kind === b.kind &&
  (a.kind !== "folder" || (b.kind === "folder" && a.connectionId === b.connectionId && a.folderId === b.folderId)) &&
  (a.kind !== "spectra" || (b.kind === "spectra" && a.folder === b.folder));

export function MailApplication({ openEmail }: { openEmail?: string }) {
  const router = useRouter();
  const boxes = useQuery(api.mail.boxes, useAuthedArgs({}, "account"));
  const counts = useQuery(api.mail.folderCounts, useAuthedArgs({}, "account"));
  const needsLane = useQuery(api.mail.lanes, useAuthedArgs({}, "account"));
  const checkOnOpen = useMutation(api.mail.checkOnOpen);
  const noteUnread = useMutation(api.mail.noteUnread);
  const createEmail = useMutation(api.mail.createEmail);
  const unsend = useMutation(api.mail.unsend);
  const [place, setPlace] = useState<Place>(() => (openEmail ? { kind: "spectra", folder: "drafts" } : { kind: "all" }));
  const [open, setOpen] = useState<Open>(() => (openEmail ? { kind: "compose", id: openEmail as Id<"emailEnvelopes"> } : null));
  const [chip, setChip] = useState<Chip | null>(null);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<MailSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [folders, setFolders] = useState<Record<string, { list: MailFolder[]; error?: string } | undefined>>({});
  const [listing, setListing] = useState<Listing>({ items: [], next: {}, loading: false, error: null });
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [settings, setSettings] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const loadToken = useRef(0);
  const sorted = useRef(new Set<string>());

  useEffect(() => {
    void checkOnOpen({}).catch(() => undefined);
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(tick);
  }, [checkOnOpen]);

  const readable = useMemo(() => (boxes ?? []).filter((box) => box.provider === "microsoft" && box.state === "active"), [boxes]);
  const boxOf = useCallback((connectionId: string) => (boxes ?? []).find((box) => box.connectionId === connectionId), [boxes]);
  const versions = readable.map((box) => `${box.connectionId}:${box.version}`).join(",");
  const schools = useMemo(() => new Set((boxes ?? []).map((box) => schoolDomain(box.address)).filter((domain): domain is string => Boolean(domain))), [boxes]);
  const sortingOn = (boxes ?? []).some((box) => box.sorting);
  const needs = useMemo(() => new Set(needsLane ?? []), [needsLane]);
  const serverFilter: ListFilter = chip === "unread" || chip === "attachments" ? chip : null;

  // Each Outlook account's folders, once, and its inbox count for the rail.
  useEffect(() => {
    for (const box of readable) {
      if (folders[box.connectionId]) continue;
      setFolders((current) => ({ ...current, [box.connectionId]: { list: [] } }));
      listFolders(box.connectionId)
        .then((list) => {
          setFolders((current) => ({ ...current, [box.connectionId]: { list } }));
          const inbox = list.find((folder) => folder.well === "inbox");
          if (inbox && inbox.unread !== box.unread) void noteUnread({ mailboxId: box.id, unread: inbox.unread }).catch(() => undefined);
        })
        .catch((error: Error) => setFolders((current) => ({ ...current, [box.connectionId]: { list: [], error: error.message } })));
    }
  }, [readable, folders, noteUnread]);

  const sortNew = useCallback(
    (box: MailboxWire, items: MailSummary[]) => {
      if (!box.sorting) return;
      const fresh = items.filter((item) => !sorted.current.has(item.id)).slice(0, SORT_BATCH);
      if (!fresh.length) return;
      for (const item of fresh) sorted.current.add(item.id);
      void requestSpectra("/api/spectra/mail/sort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mailboxId: box.id,
          emails: fresh.map((item) => ({
            id: item.id,
            from: item.from ? `${recipientLabel(item.from)} <${item.from.address}>` : "",
            subject: item.subject,
            snippet: item.snippet.slice(0, SNIPPET_CHARS),
            receivedAt: item.receivedAt,
          })),
        }),
      }).catch(() => undefined);
    },
    [],
  );

  const load = useCallback(
    async (quiet = false, more = false) => {
      if (place.kind === "spectra") return;
      const token = ++loadToken.current;
      const targets =
        place.kind === "all"
          ? readable.map((box) => ({ box, folderId: "inbox" }))
          : readable.filter((box) => box.connectionId === place.connectionId).map((box) => ({ box, folderId: place.folderId }));
      if (!targets.length) {
        setListing({ items: [], next: {}, loading: false, error: null });
        return;
      }
      if (!quiet) setListing((current) => ({ ...current, loading: true, error: null, ...(more ? {} : { items: [] }) }));
      const results = await Promise.allSettled(
        targets.map(async ({ box, folderId }) => {
          const nextLink = more ? listing.next[box.connectionId] : null;
          if (more && !nextLink) return { box, items: [] as MailSummary[], next: null };
          const page = await listMessages(box.connectionId, folderId, serverFilter, nextLink);
          return { box, ...page };
        }),
      );
      if (token !== loadToken.current) return;
      const pages = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      const incoming = pages.flatMap((page) => page.items);
      setListing((current) => {
        const kept = more ? current.items : [];
        const merged = [...new Map([...kept, ...incoming].map((item) => [item.id, item])).values()].sort((a, b) => b.receivedAt - a.receivedAt);
        const next = { ...(more ? current.next : {}) };
        for (const page of pages) next[page.box.connectionId] = page.next;
        return { items: merged, next, loading: false, error: failure && !pages.length ? words(failure.reason) : null };
      });
      for (const page of pages) if (place.kind === "all" || (place.kind === "folder" && folders[page.box.connectionId]?.list.find((folder) => folder.id === place.folderId)?.well === "inbox")) sortNew(page.box, page.items);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [place, readable.length, serverFilter, listing.next, sortNew],
  );

  // A new place or filter reads afresh; a ping from the provider or the two-minute check reads quietly.
  const placeKey = place.kind === "folder" ? `${place.connectionId}/${place.folderId}` : place.kind === "spectra" ? `spectra/${place.folder}` : "all";
  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey, serverFilter, readable.length]);
  const seenVersions = useRef(versions);
  useEffect(() => {
    if (seenVersions.current === versions) return;
    seenVersions.current = versions;
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versions]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  // Outlook's own search, across the accounts shown.
  useEffect(() => {
    const words = search.trim();
    if (place.kind === "spectra" || words.length < 2) {
      setFound(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      const scope = place.kind === "folder" ? readable.filter((box) => box.connectionId === place.connectionId) : readable;
      void Promise.allSettled(scope.map((box) => searchMessages(box.connectionId, words))).then((results) => {
        setFound(results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])).sort((a, b) => b.receivedAt - a.receivedAt));
        setSearching(false);
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [search, place, readable]);

  const spectraFolder = place.kind === "spectra" ? place.folder : null;
  const envelopes = useQuery(api.mail.envelopes, useAuthedArgs(spectraFolder ? { folder: spectraFolder } : "skip", "account"));

  const shown = useMemo(() => {
    const base = found ?? listing.items;
    return base.filter((item) => {
      if (chip === "school") return fromDomain(item.from?.address, schools);
      if (chip === "people") return item.focused;
      if (chip === "needs") return needs.has(item.id);
      if (found && chip === "unread") return item.unread;
      if (found && chip === "attachments") return item.attachments;
      return true;
    });
  }, [found, listing.items, chip, schools, needs]);

  const known = useMemo(() => {
    let list: Recipient[] = [];
    for (const item of listing.items) if (item.from) list = addRecipients(list, [item.from]);
    return list.slice(0, 300);
  }, [listing.items]);

  const unreadAll = readable.reduce((sum, box) => sum + box.unread, 0);
  const defaultBox = (boxes ?? []).find((box) => box.isDefault) ?? (boxes ?? [])[0];

  function goTo(next: Place) {
    if (!samePlace(place, next)) {
      setPlace(next);
      setOpen(null);
      setFound(null);
      setSearch("");
      if (chip === "unread" || chip === "attachments" || next.kind === "spectra") setChip(null);
    }
  }

  async function write() {
    try {
      const id = await createEmail({ bodyHtml: signatureHtml(defaultBox), ...(defaultBox ? { connectionId: defaultBox.connectionId } : {}) });
      setOpen({ kind: "compose", id });
    } catch (error) {
      toast.error(words(error));
    }
  }

  function leave(id: string) {
    setLeaving((current) => new Set(current).add(id));
    window.setTimeout(() => {
      setListing((current) => ({ ...current, items: current.items.filter((item) => item.id !== id) }));
      setFound((current) => current?.filter((item) => item.id !== id) ?? null);
      setLeaving((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }, LEAVE_MS);
  }

  /** The next email in the list, to read after this one goes. */
  function after(id: string) {
    const index = shown.findIndex((item) => item.id === id);
    const next = shown[index + 1] ?? shown[index - 1];
    return next && next.id !== id ? ({ kind: "mail", id: next.id, connectionId: next.connectionId } as const) : null;
  }

  async function act(action: ReaderAction, message: MailMessage) {
    const box = boxOf(message.connectionId);
    try {
      if (action === "reply" || action === "replyAll" || action === "forward") {
        const people = replyRecipients(message, box?.address ?? "", action);
        const id = await createEmail({
          connectionId: message.connectionId as Id<"cloudConnections">,
          to: people.to,
          cc: people.cc,
          subject: replySubject(message.subject, action),
          bodyHtml: signatureHtml(box),
          replyTo: {
            messageId: message.id,
            mode: action,
            subject: message.subject,
            ...(message.from ? { from: recipientLabel(message.from) } : {}),
            quoteHtml: cleanEmail(message.html, { showImages: false }).html.slice(0, 200_000),
          },
        });
        setOpen({ kind: "compose", id });
        return;
      }
      if (action === "unread") {
        await setRead(message.connectionId, message.id, false);
        setListing((current) => ({ ...current, items: current.items.map((item) => (item.id === message.id ? { ...item, unread: true } : item)) }));
        if (box) void noteUnread({ mailboxId: box.id, unread: box.unread + 1 }).catch(() => undefined);
        setOpen(null);
        toast("Marked unread");
        return;
      }
      const to = action === "archive" ? "archive" : "deleteditems";
      const nextOpen = after(message.id);
      const movedId = await moveMessage(message.connectionId, message.id, to);
      leave(message.id);
      setOpen(nextOpen);
      toast(action === "archive" ? "Archived" : "Moved to Trash", {
        action: {
          label: "Undo",
          onClick: () =>
            void moveMessage(message.connectionId, movedId, "inbox")
              .then(() => load(true))
              .catch((error) => toast.error(words(error))),
        },
      });
    } catch (error) {
      toast.error(words(error));
    }
  }

  function sent(id: Id<"emailEnvelopes">, scheduled: boolean, sendAt: number) {
    setOpen(null);
    const undo = {
      label: "Undo",
      onClick: () =>
        void unsend({ id })
          .then(() => {
            setPlace({ kind: "spectra", folder: "drafts" });
            setOpen({ kind: "compose", id });
          })
          .catch((error) => toast.error(words(error))),
    };
    if (scheduled) toast.success(`Scheduled for ${sendLabel(sendAt)}`, { action: undo });
    else toast("Sending…", { duration: Math.max(3_000, sendAt - Date.now()), action: undo });
  }

  const commands: BarCommand[] = [
    { id: "write", command: "mail.write", icon: "edit", label: "Write", pinned: true, onSelect: () => void write() },
    { id: "refresh", icon: "retry", label: "Check for new mail", labelPolicy: "never", disabled: !readable.length, onSelect: () => void load(true) },
    { id: "settings", icon: "settings", label: "Mail settings", labelPolicy: "never", onSelect: () => setSettings(true) },
  ];

  const noAccounts = boxes !== undefined && boxes.length === 0;
  const listTitle =
    place.kind === "all" ? "All inboxes" : place.kind === "folder" ? place.name : SPECTRA_FOLDERS.find((entry) => entry.folder === place.folder)!.name;
  const chips: { id: Chip; label: string; icon?: IconName }[] =
    place.kind === "spectra"
      ? []
      : [
          ...(sortingOn ? [{ id: "needs" as const, label: "Needs you", icon: "needsYou" as const }] : []),
          { id: "unread", label: "Unread" },
          { id: "attachments", label: "Has files", icon: "attach" },
          ...(schools.size ? [{ id: "school" as const, label: "From school", icon: "school" as const }] : []),
          { id: "people", label: "From people", icon: "person" },
        ];

  return (
    <div className="spectra-wave-y relative flex h-full min-h-0 overflow-hidden text-[var(--text-primary)]">
      <div className="cal-page mail-page flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-spectra-app-surface="true">
        <div className="cal-head">
          <PageHeader title="Mail" commands={commands} barLabel="Mail commands" />
        </div>
        <div className="cal-body mail-body-grid" data-side="open">
          <div className="cal-side-shell" data-spectra-section="mailboxes">
            <nav className="cal-side mail-side" aria-label="Mailboxes">
              <PlaceRow
                name="All inboxes"
                icon="inbox"
                count={unreadAll}
                on={place.kind === "all"}
                disabled={!readable.length}
                onPick={() => goTo({ kind: "all" })}
              />
              {(boxes ?? []).map((box) => (
                <LayerGroup key={box.id} title={box.nickname} ink={boxInk(box.colour)} mark={box.provider === "microsoft" ? "outlook" : "google"}>
                  {box.state === "send_only" ? (
                    <li className="mail-side-note">
                      <b>Sending only</b>
                      <span>Gmail can send from Spectra for now. Reading it here comes later.</span>
                    </li>
                  ) : box.state === "needs_permission" ? (
                    <li className="mail-side-note" data-tone="warn">
                      <b>Spectra can&apos;t reach this mailbox</b>
                      <button type="button" onClick={() => goConnect(box.provider, box.connectionId)}>
                        Reconnect
                      </button>
                    </li>
                  ) : folders[box.connectionId]?.error ? (
                    <li className="mail-side-note" data-tone="warn">
                      <span>{folders[box.connectionId]!.error}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setFolders((current) => {
                            const next = { ...current };
                            delete next[box.connectionId];
                            return next;
                          })
                        }
                      >
                        Try again
                      </button>
                    </li>
                  ) : (
                    <FolderRows
                      box={box}
                      folders={folders[box.connectionId]?.list ?? null}
                      place={place}
                      onPick={(folder) => goTo({ kind: "folder", connectionId: box.connectionId, folderId: folder.id, name: `${folder.name} · ${box.nickname}` })}
                    />
                  )}
                </LayerGroup>
              ))}
              <LayerGroup title="Written in Spectra" ink="var(--brand-primary)">
                {SPECTRA_FOLDERS.map((entry) => (
                  <li key={entry.folder}>
                    <PlaceRow
                      name={entry.name}
                      icon={entry.icon}
                      count={entry.folder === "drafts" ? (counts?.drafts ?? 0) : entry.folder === "scheduled" ? (counts?.scheduled ?? 0) : 0}
                      alert={entry.folder === "drafts" && (counts?.failed ?? 0) > 0}
                      on={place.kind === "spectra" && place.folder === entry.folder}
                      onPick={() => goTo({ kind: "spectra", folder: entry.folder })}
                    />
                  </li>
                ))}
              </LayerGroup>
              <div className="mail-side-foot">
                <AddAccount />
              </div>
            </nav>
          </div>

          <section className="cal-sheet mail-sheet" data-spectra-section="mail" data-open={open ? true : undefined}>
            <div className="mail-list-col">
              <header className="mail-list-head">
                <h2>{found ? `Results for “${search.trim()}”` : listTitle}</h2>
                {place.kind !== "spectra" && readable.length ? (
                  <SearchField value={search} onChange={setSearch} label="Search mail" placeholder="Search mail" className="mail-search" />
                ) : null}
                {chips.length && readable.length ? (
                  <div className="mail-chips-row" role="group" aria-label="Show only">
                    {chips.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        className="mail-filter"
                        data-on={chip === entry.id || undefined}
                        data-needs={entry.id === "needs" || undefined}
                        aria-pressed={chip === entry.id}
                        onClick={() => setChip(chip === entry.id ? null : entry.id)}
                      >
                        {entry.icon ? <Icon name={entry.icon} size={13} /> : <span className="mail-filter-dot" aria-hidden />}
                        {entry.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </header>

              <div className="mail-list-scroll">
                {place.kind === "spectra" ? (
                  <EnvelopeList
                    rows={envelopes}
                    folder={place.folder}
                    now={now}
                    open={open}
                    boxOf={boxOf}
                    onOpen={(row) => setOpen(row.state === "sent" ? { kind: "sent", id: row.id } : { kind: "compose", id: row.id })}
                    onWrite={() => void write()}
                  />
                ) : noAccounts ? (
                  <ConnectHero />
                ) : !readable.length && boxes ? (
                  <div className="mail-empty">
                    <span className="mail-empty-mark" aria-hidden>
                      <Icon name="send" size={24} />
                    </span>
                    <p>Nothing to read here yet</p>
                    <span>Gmail sends from Spectra for now. Connect Outlook to read your mail here too.</span>
                    <button type="button" className="mail-connect" onClick={() => goConnect("microsoft")}>
                      <Icon name="outlook" size={16} />
                      Connect Outlook
                    </button>
                  </div>
                ) : listing.error && !shown.length ? (
                  <div className="mail-empty">
                    <span className="mail-empty-mark" data-tone="warn" aria-hidden>
                      <Icon name="problem" size={24} />
                    </span>
                    <p>Couldn&apos;t open your mail</p>
                    <span>{listing.error}</span>
                    <Button variant="secondary" onClick={() => void load(false)}>
                      Try again
                    </Button>
                  </div>
                ) : (listing.loading && !listing.items.length) || (searching && !found) ? (
                  <MailGhost />
                ) : !shown.length ? (
                  <div className="mail-empty">
                    <span className="mail-empty-mark" aria-hidden>
                      <Icon name={found ? "search" : "inbox"} size={24} />
                    </span>
                    <p>{found ? "No emails match" : chip ? "Nothing here" : "All caught up"}</p>
                    <span>{found ? "Try other words, or search all inboxes." : chip ? "Nothing matches this filter. Tap it again to see everything." : "New emails show up here as they arrive."}</span>
                  </div>
                ) : (
                  <ul className="mail-rows" aria-label={listTitle}>
                    {shown.map((item, index) => {
                      const box = boxOf(item.connectionId);
                      return (
                        <MailRow
                          key={item.id}
                          item={item}
                          index={index}
                          ink={boxInk(box?.colour)}
                          account={readable.length > 1 ? box?.nickname : undefined}
                          now={now}
                          needs={needs.has(item.id)}
                          leaving={leaving.has(item.id)}
                          on={open?.kind === "mail" && open.id === item.id}
                          onOpen={() => setOpen({ kind: "mail", id: item.id, connectionId: item.connectionId })}
                        />
                      );
                    })}
                    {!found && Object.values(listing.next).some(Boolean) ? (
                      <li className="mail-more">
                        <Button variant="ghost" disabled={listing.loading} onClick={() => void load(true, true)}>
                          {listing.loading ? "Loading…" : "Show older emails"}
                        </Button>
                      </li>
                    ) : null}
                  </ul>
                )}
              </div>
            </div>

            <div className="mail-pane">
              {open?.kind === "compose" ? (
                <MailCompose key={open.id} id={open.id} boxes={boxes ?? []} known={known} onClose={() => setOpen(null)} onSent={sent} />
              ) : open?.kind === "sent" ? (
                <SentEmail key={open.id} id={open.id} boxOf={boxOf} />
              ) : open?.kind === "mail" ? (
                (() => {
                  const summary = shown.find((item) => item.id === open.id) ?? listing.items.find((item) => item.id === open.id);
                  return summary ? (
                    <MailReader
                      key={summary.id}
                      summary={summary}
                      box={boxOf(summary.connectionId)}
                      onAction={(action, message) => void act(action, message)}
                      onRead={(id) => {
                        setListing((current) => ({ ...current, items: current.items.map((item) => (item.id === id ? { ...item, unread: false } : item)) }));
                        const box = boxOf(summary.connectionId);
                        if (box && box.unread > 0) void noteUnread({ mailboxId: box.id, unread: box.unread - 1 }).catch(() => undefined);
                      }}
                    />
                  ) : null;
                })()
              ) : (
                <div className="mail-pane-empty">
                  {noAccounts && place.kind !== "spectra" ? (
                    <span>You can write one now. It waits in Drafts until an account is connected.</span>
                  ) : (
                    <>
                      <span className="mail-envelope" aria-hidden />
                      <p>{place.kind === "spectra" ? "Pick an email to open it" : "Pick an email to read it"}</p>
                    </>
                  )}
                  <Button variant="secondary" onClick={() => void write()}>
                    <Icon name="edit" size={16} />
                    Write an email
                  </Button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
      <MailSettings open={settings} boxes={boxes ?? []} onClose={() => setSettings(false)} />
      {openEmail ? <ClearEmailParam router={router} /> : null}
    </div>
  );
}

/** ?email= opens that email once; the address goes back to plain /mail. */
function ClearEmailParam({ router }: { router: ReturnType<typeof useRouter> }) {
  useEffect(() => {
    router.replace("/mail", { scroll: false });
  }, [router]);
  return null;
}

function PlaceRow({
  name,
  icon,
  ink,
  count,
  on,
  alert,
  disabled,
  onPick,
}: {
  name: string;
  icon?: IconName;
  ink?: string;
  count: number;
  on: boolean;
  alert?: boolean;
  disabled?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      className="tasks-filter mail-place"
      data-on={on || undefined}
      aria-current={on ? "page" : undefined}
      disabled={disabled}
      style={{ "--filter-ink": ink ?? "var(--brand-primary)" } as CSSProperties}
      onClick={onPick}
    >
      {icon ? <Icon name={icon} size={15} className="tasks-filter-icon" /> : <span className="tasks-filter-dot" aria-hidden />}
      <span className="tasks-filter-name">{name}</span>
      {alert ? <span className="mail-place-alert" aria-label="Something couldn't be sent" /> : null}
      {count ? (
        <span key={count} className="tasks-filter-count mail-count">
          {count > 999 ? "999+" : count}
        </span>
      ) : null}
    </button>
  );
}

function FolderRows({ box, folders, place, onPick }: { box: MailboxWire; folders: MailFolder[] | null; place: Place; onPick: (folder: MailFolder) => void }) {
  const [more, setMore] = useState(false);
  if (!folders || !folders.length)
    return (
      <li className="mail-side-loading" aria-busy>
        <span />
        <span />
      </li>
    );
  const known = folders.filter((folder) => folder.well);
  const own = folders.filter((folder) => !folder.well);
  const row = (folder: MailFolder) => (
    <li key={folder.id}>
      <PlaceRow
        name={folder.name}
        icon={folder.well ? FOLDER_ICON[folder.well] : "folder"}
        ink={boxInk(box.colour)}
        count={folder.well === "inbox" || !folder.well ? folder.unread : 0}
        on={place.kind === "folder" && place.connectionId === box.connectionId && place.folderId === folder.id}
        onPick={() => onPick(folder)}
      />
    </li>
  );
  return (
    <>
      {known.map(row)}
      {own.length ? (
        <li>
          <button type="button" className="mail-more-folders" aria-expanded={more} onClick={() => setMore((value) => !value)}>
            <Icon name="chevronRight" size={13} className="mail-more-caret" />
            {more ? "Fewer folders" : `${own.length} more ${own.length === 1 ? "folder" : "folders"}`}
          </button>
        </li>
      ) : null}
      {more ? own.map(row) : null}
    </>
  );
}

function MailRow({
  item,
  index,
  ink,
  account,
  now,
  needs,
  leaving,
  on,
  onOpen,
}: {
  item: MailSummary;
  index: number;
  ink: string;
  account?: string;
  now: number;
  needs: boolean;
  leaving: boolean;
  on: boolean;
  onOpen: () => void;
}) {
  return (
    <li
      className="mail-row"
      data-unread={item.unread || undefined}
      data-on={on || undefined}
      data-leaving={leaving || undefined}
      style={{ "--box-ink": ink, "--row-index": Math.min(index, 14) } as CSSProperties}
    >
      <button type="button" className="mail-row-hit" aria-current={on || undefined} onClick={onOpen}>
        <span className="mail-row-stripe" aria-hidden />
        <span className="mail-avatar" aria-hidden>
          {initialOf(item.from)}
        </span>
        <span className="mail-row-main">
          <span className="mail-row-line">
            <span className="mail-row-from">{item.from ? recipientLabel(item.from) : "Unknown sender"}</span>
            {needs ? (
              <span className="mail-needs" title="Asks you for something">
                <Icon name="needsYou" size={12} />
              </span>
            ) : null}
            {item.attachments ? <Icon name="attach" size={13} className="mail-row-mark" aria-label="Has files" /> : null}
            <time className="mail-row-time">{listTime(item.receivedAt, now)}</time>
          </span>
          <span className="mail-row-subject">{item.subject}</span>
          <span className="mail-row-snippet">
            {account ? <i>{account}</i> : null}
            {item.snippet}
          </span>
        </span>
      </button>
    </li>
  );
}

function EnvelopeList({
  rows,
  folder,
  now,
  open,
  boxOf,
  onOpen,
  onWrite,
}: {
  rows: EnvelopeWire[] | undefined;
  folder: "drafts" | "scheduled" | "sent";
  now: number;
  open: Open;
  boxOf: (connectionId: string) => MailboxWire | undefined;
  onOpen: (row: EnvelopeWire) => void;
  onWrite: () => void;
}) {
  if (rows === undefined) return <MailGhost />;
  if (!rows.length)
    return (
      <div className="mail-empty">
        <span className="mail-empty-mark" aria-hidden>
          <Icon name={folder === "drafts" ? "edit" : folder === "scheduled" ? "clock" : "send"} size={24} />
        </span>
        <p>{folder === "drafts" ? "No drafts" : folder === "scheduled" ? "Nothing scheduled" : "Nothing sent lately"}</p>
        <span>
          {folder === "drafts"
            ? "Emails you start and don't send wait here."
            : folder === "scheduled"
              ? "Pick “Send later” next to Send to have an email go at a set time."
              : "Emails sent from Spectra stay here for 30 days. Your account's Sent folder keeps them for good."}
        </span>
        {folder === "drafts" ? (
          <Button variant="secondary" onClick={onWrite}>
            <Icon name="edit" size={16} />
            Write an email
          </Button>
        ) : null}
      </div>
    );
  return (
    <ul className="mail-rows">
      {rows.map((row, index) => {
        const box = row.connectionId ? boxOf(row.connectionId) : undefined;
        const people = [...row.to, ...row.cc, ...row.bcc].map(recipientLabel);
        const waiting = row.state === "scheduled" && row.editingAt !== undefined && (row.sendAt ?? 0) <= now;
        const badge =
          row.state === "failed"
            ? { tone: "error", text: "Couldn't send" }
            : row.state === "sending"
              ? { tone: "info", text: "Sending" }
              : row.state === "scheduled"
                ? { tone: waiting ? "wait" : "info", text: waiting ? "Waiting for you" : `Sends ${sendLabel(row.sendAt ?? now, now)}` }
                : row.state === "sent"
                  ? { tone: "quiet", text: `Sent ${listTime(row.sentAt ?? row.updatedAt, now)}` }
                  : row.origin === "ai"
                    ? { tone: "quiet", text: "Written by Spectra" }
                    : null;
        const on = (open?.kind === "compose" || open?.kind === "sent") && open.id === row.id;
        return (
          <li key={row.id} className="mail-row is-envelope" data-on={on || undefined} style={{ "--box-ink": boxInk(box?.colour), "--row-index": Math.min(index, 14) } as CSSProperties}>
            <button type="button" className="mail-row-hit" aria-current={on || undefined} onClick={() => onOpen(row)}>
              <span className="mail-row-stripe" aria-hidden />
              <span className="mail-row-main">
                <span className="mail-row-line">
                  <span className="mail-row-from">{people.length ? `To ${people.slice(0, 3).join(", ")}${people.length > 3 ? ` and ${people.length - 3} more` : ""}` : "No one yet"}</span>
                  {row.attachments.length ? <Icon name="attach" size={13} className="mail-row-mark" aria-label="Carries artifacts" /> : null}
                  <time className="mail-row-time">{listTime(row.updatedAt, now)}</time>
                </span>
                <span className="mail-row-subject">{row.subject || "(no subject)"}</span>
                <span className="mail-row-snippet">{row.preview || (row.replyTo ? `Reply to “${row.replyTo.subject}”` : "Nothing written yet")}</span>
                {badge ? (
                  <span className="mail-badge" data-tone={badge.tone} title={row.state === "failed" ? row.lastError : undefined}>
                    {badge.text}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function SentEmail({ id, boxOf }: { id: Id<"emailEnvelopes">; boxOf: (connectionId: string) => MailboxWire | undefined }) {
  const row = useQuery(api.mail.envelope, useAuthedArgs({ id }, "account"));
  const html = useMemo(() => (row ? cleanEmail(row.bodyHtml || "<p></p>", { showImages: true }).html : ""), [row]);
  if (row === undefined) return <div className="mail-paper is-loading" aria-busy />;
  if (row === null) return <div className="mail-reader-note">This email isn&apos;t here any more.</div>;
  const box = row.connectionId ? boxOf(row.connectionId) : undefined;
  return (
    <article className="mail-reader" style={{ "--box-ink": boxInk(box?.colour) } as CSSProperties}>
      <header className="mail-reader-head">
        <h2 className="mail-reader-subject">{row.subject || "(no subject)"}</h2>
        <div className="mail-reader-from">
          <span className="mail-avatar" aria-hidden>
            <Icon name="send" size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="mail-reader-sender">
              <b>From {box?.address ?? "your account"}</b>
            </p>
            <p className="mail-reader-to">To {[...row.to, ...row.cc, ...row.bcc].map(recipientLabel).join(", ")}</p>
          </div>
          <time className="mail-reader-time">Sent {row.sentAt ? sendLabel(row.sentAt).replace(/^today at /, "today, ") : ""}</time>
        </div>
      </header>
      <div className="mail-paper-wrap">
        <EmailFrame html={`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:20px 24px;font:14px/1.55 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#1b1b1f;background:#fff}</style></head><body>${html}</body></html>`} title={row.subject} />
      </div>
      {plainWords(row.bodyHtml) ? null : <p className="mail-reader-note">This email had no words, only what it carried.</p>}
    </article>
  );
}

/** To the provider's sign-in, with Mail ticked, and back here after. */
function goConnect(provider: "microsoft" | "google", connectionId?: string) {
  window.location.assign(connectHref(provider, hereForReturn(), { abilities: ["mail"], ...(connectionId ? { connectionId } : {}) }));
}

function AddAccount() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mail-add" data-open={open || undefined}>
      <button type="button" className="mail-add-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Icon name="add" size={14} />
        Add an account
      </button>
      {open ? (
        <div className="mail-add-options">
          <button type="button" onClick={() => goConnect("microsoft")}>
            <Icon name="outlook" size={16} />
            Outlook
          </button>
          <button type="button" onClick={() => goConnect("google")}>
            <Icon name="google" size={16} />
            Gmail
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ConnectHero() {
  return (
    <div className="mail-hero">
      <span className="mail-envelope is-big" aria-hidden />
      <p>Bring your email here</p>
      <span>Read Outlook and write emails with Spectra&apos;s editor. Gmail can send from here for now.</span>
      <div className="mail-hero-actions">
        <button type="button" className="mail-connect" onClick={() => goConnect("microsoft")}>
          <Icon name="outlook" size={16} />
          Connect Outlook
        </button>
        <button type="button" className="mail-connect" data-quiet onClick={() => goConnect("google")}>
          <Icon name="google" size={16} />
          Connect Gmail
        </button>
      </div>
    </div>
  );
}

function MailGhost() {
  return (
    <div className="mail-ghost" aria-hidden>
      {Array.from({ length: 7 }, (_, index) => (
        <span key={index} style={{ "--row-index": index } as CSSProperties} />
      ))}
    </div>
  );
}
