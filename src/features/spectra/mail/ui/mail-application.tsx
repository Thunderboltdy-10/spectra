"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { Icon, type IconName } from "@/components/icons";
import type { BarCommand } from "@/components/ui/adaptive-bar";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { PageHeader } from "@/components/ui/page-header";
import { SearchField } from "@/components/ui/search-field";
import { PhonePanelTab } from "@/components/ui/side-panel";
import { useNarrowerThan } from "@/components/ui/use-narrower-than";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { EnvelopeWire, MailboxWire } from "../../../../../convex/mail";
import { replySubject } from "@/lib/connectors/mail-format";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import { requestSpectra } from "../../data/request";
import { useBackCloses, usePhone } from "../../shell/phone";
import { goConnect } from "../connect-mail";
import { outlookKeptElsewhere } from "../inbox-words";
import { cleanEmail } from "../clean-email";
import { boxInk } from "../ink";
import {
  knowMailboxes,
  listFolders,
  listMessages,
  moveMessage,
  searchMessages,
  setFlag,
  setRead,
  type ListFilter,
  type MailFolder,
  type MailMessage,
  type MailSummary,
  type MoveTarget,
  type WellKnown,
} from "../reading";
import { addRecipients, fromDomain, recipientLabel, replyRecipients, schoolDomain, type Recipient } from "../recipients";
import { SNIPPET_CHARS, SORT_BACKLOG, SORT_BATCH, sortable } from "../sorting";
import { sendLabel } from "../when-words";
import { MailCompose, plainWords } from "./mail-compose";
import { BulkBar, Empty, EnvelopeRows, ListSection, MailGhost, MailRows, NewDraftButton, type QuickAction } from "./mail-list";
import { EmailFrame, MailReader, useThemeLook, type ReaderAction, type ReadyReply } from "./mail-reader";
import { MailAsk } from "./mail-ask";
import { MailSettings } from "./mail-settings";
import { RAIL_ADD, RAIL_TAB_BODY, RAIL_TAB_CLOSE, railTabClass } from "../../components/rail-tabs";
import { MailSide, SPECTRA_HELD, STANDARD, sameFolder, type Folder } from "./mail-side";
import { Avatar } from "./mail-list";
import { ProviderMark, boxName } from "./provider-mark";

/*
 * Mail (docs/workspace/05-mail.md): every inbox in one place, Outlook and
 * Gmail alike. The menu on top of the sidebar shows every account together
 * or one of them; the folders below are the same for both providers. The
 * list and the email read are fetched straight from the provider by this
 * page; Spectra keeps only what was written here (Drafts, Scheduled, and
 * what was sent from an account it can't read). Mail and the emails being
 * written stay open as tabs in the row along the top, as the Library's.
 */

type Chip = "unread" | "attachments" | "flagged" | "school" | "people" | "needs";

type Open = { kind: "mail"; id: string; connectionId: string } | { kind: "compose"; id: Id<"emailEnvelopes"> } | { kind: "sent"; id: Id<"emailEnvelopes"> } | null;

type Reading = Extract<Open, { kind: "mail" | "sent" }>;

type Listing = { items: MailSummary[]; next: Record<string, string | null>; loading: boolean; error: string | null };

const POLL_MS = 120_000;
/**
 * Mail arrives a little at a time: a short first page shows at once, a few more
 * follow once the folder has been looked at for a moment, and the rest as the
 * list is scrolled. The quiet checks only read the top again.
 */
const FIRST_PAGE = 10;
const MORE_PAGE = 10;
const SETTLE_MS = 4_000;
/** What an empty standard folder is for. */
const EMPTY_FOLDER: Record<string, string> = {
  inbox: "New emails show up here as they arrive.",
  starred: "Star an email to keep it here.",
  drafts: "Emails you start and don't send yet wait here.",
  sentitems: "Emails you send show up here.",
  archive: "Archived emails leave the inbox and wait here.",
  junkemail: "Emails your provider takes for junk land here.",
  deleteditems: "Deleted emails wait here until your provider clears them.",
};
/** Emails being written that stay open as tabs; the oldest closes (saved) past this. */
const MAX_DRAFTS = 6;
const LEAVE_MS = 320;
const SCOPE_KEY = "spectra.mail.scope";
const SIDE_KEY = "spectra.mail.side";

/** Each provider's name for the folders every account shows. */
const GMAIL_IDS: Record<WellKnown, string> = { inbox: "INBOX", starred: "STARRED", sentitems: "SENT", drafts: "DRAFT", archive: "ALL", junkemail: "SPAM", deleteditems: "TRASH" };
const folderIdFor = (box: MailboxWire, well: WellKnown) => (box.provider === "google" ? GMAIL_IDS[well] : well);

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^[A-Z_]+:\s*/, "").replace(/^Uncaught Error:\s*/, "");

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A new email starts with the account's signature under an empty line. */
const signatureHtml = (box: MailboxWire | undefined) => (box?.signature.trim() ? `<p></p><p>${escapeHtml(box.signature.trim()).replace(/\n/g, "<br>")}</p>` : "");

function readStored(key: string, otherwise: string) {
  try {
    return window.localStorage.getItem(key) ?? otherwise;
  } catch {
    return otherwise;
  }
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Kept for this visit only.
  }
}

export function MailApplication({ openEmail }: { openEmail?: string }) {
  const router = useRouter();
  const boxes = useQuery(api.mail.boxes, useAuthedArgs({}, "account"));
  const counts = useQuery(api.mail.folderCounts, useAuthedArgs({}, "account"));
  const needsLane = useQuery(api.mail.lanes, useAuthedArgs({}, "account"));
  const checkOnOpen = useMutation(api.mail.checkOnOpen);
  const noteUnread = useMutation(api.mail.noteUnread);
  const keepOlder = useMutation(api.mailStore.keepOlder);
  const createEmail = useMutation(api.mail.createEmail);
  const unsend = useMutation(api.mail.unsend);
  const replies = useQuery(api.mailWork.readyReplies, useAuthedArgs({}, "account"));
  const openReply = useMutation(api.mailWork.openReply);
  const dismissReply = useMutation(api.mailWork.dismissReply);
  const readyIds = useMemo(() => new Set((replies ?? []).map((reply) => reply.messageId)), [replies]);
  const [scope, setScopeState] = useState("all");
  const [collapsed, setCollapsedState] = useState(false);
  /** The kept fold is in place: only after it do the sidebar's widths animate (as Calendar's). */
  const [settled, setSettled] = useState(false);
  const [folder, setFolder] = useState<Folder>(() => ({ kind: "standard", id: openEmail ? "drafts" : "inbox" }));
  const [open, setOpen] = useState<Open>(() => (openEmail ? { kind: "compose", id: openEmail as Id<"emailEnvelopes"> } : null));
  const [drafts, setDrafts] = useState<Id<"emailEnvelopes">[]>(() => (openEmail ? [openEmail as Id<"emailEnvelopes">] : []));
  const [reading, setReading] = useState<Reading | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  /** Drafts still exactly as "New email" made them: "+" goes back to one instead of making another. */
  const [blanks, setBlanks] = useState<ReadonlySet<string>>(new Set());
  const frameRef = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  // With little room it is the list or the email, never slivers of both.
  const single = useNarrowerThan(frameRef, 760);
  const folded = collapsed || single;
  /** On a phone the mailboxes are a sheet, up only while it is asked for. */
  const [sideUp, setSideUp] = useState(false);
  const putAway = useCallback(() => setOpen(null), []);
  useBackCloses(phone && Boolean(open), putAway);
  const [chip, setChip] = useState<Chip | null>(null);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<MailSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [folders, setFolders] = useState<Record<string, { list: MailFolder[]; error?: string } | undefined>>({});
  const [listing, setListing] = useState<Listing>({ items: [], next: {}, loading: false, error: null });
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [settings, setSettings] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const loadToken = useRef(0);
  const sorted = useRef(new Set<string>());
  const lastPicked = useRef<string | null>(null);

  // What was chosen last time: the accounts shown and the sidebar folded or not.
  useEffect(() => {
    setScopeState(readStored(SCOPE_KEY, "all"));
    setCollapsedState(readStored(SIDE_KEY, "open") === "closed");
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setSettled(true));
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, []);
  const setScope = (next: string) => {
    setScopeState(next);
    store(SCOPE_KEY, next);
  };
  const setCollapsed = (next: boolean) => {
    setCollapsedState(next);
    store(SIDE_KEY, next ? "closed" : "open");
  };

  useEffect(() => {
    void checkOnOpen({}).catch(() => undefined);
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(tick);
  }, [checkOnOpen]);

  useEffect(() => {
    if (boxes) knowMailboxes(boxes);
  }, [boxes]);

  // A chosen account that's gone: back to every account.
  useEffect(() => {
    if (boxes && scope !== "all" && !boxes.some((box) => box.connectionId === scope)) setScope("all");
  }, [boxes, scope]);

  const inScope = useMemo(() => (boxes ?? []).filter((box) => scope === "all" || box.connectionId === scope), [boxes, scope]);
  const readable = useMemo(() => inScope.filter((box) => box.state === "active"), [inScope]);
  const readableAll = useMemo(() => (boxes ?? []).filter((box) => box.state === "active"), [boxes]);
  const sendOnlyIds = useMemo(() => new Set(inScope.filter((box) => box.state !== "active").map((box) => box.connectionId)), [inScope]);
  const boxOf = useCallback((connectionId: string) => (boxes ?? []).find((box) => box.connectionId === connectionId), [boxes]);
  const versions = readable.map((box) => `${box.connectionId}:${box.version}`).join(",");
  const schools = useMemo(() => new Set((boxes ?? []).map((box) => schoolDomain(box.address)).filter((domain): domain is string => Boolean(domain))), [boxes]);
  const sortingOn = (boxes ?? []).some((box) => box.sorting);
  const needs = useMemo(() => new Set(needsLane ?? []), [needsLane]);
  const serverFilter: ListFilter = chip === "unread" || chip === "attachments" || chip === "flagged" ? chip : null;
  const standard = folder.kind === "standard" ? folder.id : null;
  const providerFolder = folder.kind === "own" || (standard !== null && standard !== "scheduled");
  // With only sending accounts in view, the provider folders stay greyed; Spectra's own still open.
  const readsNone = boxes !== undefined && readable.length === 0;

  // A folder the chosen accounts can't open sends the list to Drafts.
  useEffect(() => {
    if (readsNone && standard && !SPECTRA_HELD.has(standard)) setFolder({ kind: "standard", id: "drafts" });
    if (folder.kind === "own" && scope !== folder.connectionId) setFolder({ kind: "standard", id: "inbox" });
  }, [readsNone, standard, folder, scope]);

  // Each readable account's folders, once, and its inbox count for the rail.
  useEffect(() => {
    for (const box of readableAll) {
      if (folders[box.connectionId]) continue;
      setFolders((current) => ({ ...current, [box.connectionId]: { list: [] } }));
      listFolders(box.connectionId)
        .then((list) => {
          setFolders((current) => ({ ...current, [box.connectionId]: { list } }));
          const inbox = list.find((entry) => entry.well === "inbox");
          if (inbox && inbox.unread !== box.unread) void noteUnread({ mailboxId: box.id, unread: inbox.unread }).catch(() => undefined);
        })
        .catch((error: Error) => setFolders((current) => ({ ...current, [box.connectionId]: { list: [], error: error.message } })));
    }
  }, [readableAll, folders, noteUnread]);

  // Only what arrived since sorting was switched on, and the newest few already there: older pages are never sent.
  const sortNew = useCallback((box: MailboxWire, items: MailSummary[], older: boolean) => {
    // An inbox Spectra keeps the words of is sorted by itself, with or without this page (convex/mailWork.ts).
    if (!box.sorting || box.kept || !box.alone) return;
    const unsorted = items.filter((item) => !sorted.current.has(item.id));
    const fresh = sortable(unsorted, box.sortingSince ?? 0, older ? 0 : SORT_BACKLOG).slice(0, SORT_BATCH);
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
  }, []);

  const targets = useMemo(() => {
    if (folder.kind === "own") return readable.filter((box) => box.connectionId === folder.connectionId).map((box) => ({ box, folderId: folder.folderId }));
    if (!standard || standard === "scheduled") return [];
    return readable.map((box) => ({ box, folderId: folderIdFor(box, standard) }));
  }, [folder, standard, readable]);

  const load = useCallback(
    async (quiet = false, more = false) => {
      const token = ++loadToken.current;
      if (!targets.length) {
        setListing({ items: [], next: {}, loading: false, error: null });
        return;
      }
      if (!quiet) setListing((current) => ({ ...current, loading: true, error: null, ...(more ? {} : { items: [] }) }));
      const results = await Promise.allSettled(
        targets.map(async ({ box, folderId }) => {
          const nextLink = more ? listing.next[box.connectionId] : null;
          if (more && !nextLink) return { box, items: [] as MailSummary[], next: null };
          const page = await listMessages(box.connectionId, folderId, serverFilter, nextLink, more ? MORE_PAGE : FIRST_PAGE);
          return { box, ...page };
        }),
      );
      if (token !== loadToken.current) return;
      const pages = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      const incoming = pages.flatMap((page) => page.items);
      setListing((current) => {
        // A quiet check read only the top: what is older than its page stays, with the way on from there.
        const floors = new Map<string, number>(pages.map((page) => [String(page.box.connectionId), page.items.length ? Math.min(...page.items.map((item) => item.receivedAt)) : -Infinity]));
        const refreshed = quiet && !more;
        const kept = more
          ? current.items
          : refreshed
            ? current.items.filter((item) => {
                const floor = floors.get(item.connectionId);
                return floor === undefined ? true : item.receivedAt < floor;
              })
            : [];
        const merged = [...new Map([...kept, ...incoming].map((item) => [item.id, item])).values()].sort((a, b) => b.receivedAt - a.receivedAt);
        const next = { ...(more || refreshed ? current.next : {}) };
        for (const page of pages) {
          const olderKept = refreshed && kept.some((item) => item.connectionId === page.box.connectionId);
          if (!olderKept) next[page.box.connectionId] = page.next;
        }
        return { items: merged, next, loading: false, error: failure && !pages.length ? words(failure.reason) : null };
      });
      if (failure && pages.length) toast.error(`One account didn't answer: ${words(failure.reason)}`);
      if (standard === "inbox") for (const page of pages) sortNew(page.box, page.items, more);
      // Scrolled past the newest: Spectra keeps the next older ones too, a page at a time (convex/mailStore.ts).
      if (more && standard === "inbox" && !serverFilter)
        for (const page of pages) if (page.items.length) void keepOlder({ connectionId: page.box.connectionId }).catch(() => undefined);
    },
    [targets, serverFilter, listing.next, sortNew, standard, keepOlder],
  );

  // A new place, account or filter reads afresh; a ping from the provider or the two-minute check reads quietly.
  const placeKey = `${scope}|${folder.kind === "own" ? `${folder.connectionId}/${folder.folderId}` : folder.id}|${readable.length}`;
  useEffect(() => {
    setSelected(new Set());
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey, serverFilter]);
  // Looked at for a moment: a few more, read before they're scrolled to.
  const loadRef = useRef(load);
  loadRef.current = load;
  const listingRef = useRef(listing);
  listingRef.current = listing;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = listingRef.current;
      if (document.visibilityState === "visible" && !now.loading && Object.values(now.next).some(Boolean) && now.items.length <= FIRST_PAGE * Math.max(1, targets.length))
        void loadRef.current(true, true);
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey, serverFilter]);
  // Scrolled near the end: the next page, once at a time.
  const moreRef = useRef<HTMLDivElement | null>(null);
  const hasMore = !found && Object.values(listing.next).some(Boolean);
  useEffect(() => {
    const sentinel = moreRef.current;
    if (!sentinel || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !listingRef.current.loading) void loadRef.current(true, true);
      },
      { rootMargin: "0px 0px 600px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, listing.items.length]);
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

  // The provider's own search, across the accounts shown.
  useEffect(() => {
    const term = search.trim();
    if (term.length < 2 || !readable.length) {
      setFound(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      const accounts = folder.kind === "own" ? readable.filter((box) => box.connectionId === folder.connectionId) : readable;
      void Promise.allSettled(accounts.map((box) => searchMessages(box.connectionId, term))).then((results) => {
        setFound(results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])).sort((a, b) => b.receivedAt - a.receivedAt));
        setSearching(false);
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [search, folder, readable]);

  const envelopeFolder = standard === "drafts" ? "drafts" : standard === "scheduled" ? "scheduled" : standard === "sentitems" && sendOnlyIds.size ? "sent" : null;
  const envelopesRaw = useQuery(api.mail.envelopes, useAuthedArgs(envelopeFolder ? { folder: envelopeFolder } : "skip", "account"));
  const envelopes = useMemo(() => {
    if (!envelopesRaw) return envelopesRaw;
    return envelopesRaw.filter((row) => {
      if (envelopeFolder === "sent") return Boolean(row.connectionId && sendOnlyIds.has(row.connectionId));
      return scope === "all" || !row.connectionId || row.connectionId === scope;
    });
  }, [envelopesRaw, envelopeFolder, sendOnlyIds, scope]);

  const shown = useMemo(() => {
    const base = found ?? listing.items;
    return base.filter((item) => {
      if (chip === "school") return fromDomain(item.from?.address, schools);
      if (chip === "people") return item.focused;
      if (chip === "needs") return needs.has(item.id);
      if (found && chip === "unread") return item.unread;
      if (found && chip === "attachments") return item.attachments;
      if (found && chip === "flagged") return item.flagged;
      return true;
    });
  }, [found, listing.items, chip, schools, needs]);

  const known = useMemo(() => {
    let list: Recipient[] = [];
    for (const item of listing.items) {
      if (item.from) list = addRecipients(list, [item.from]);
      list = addRecipients(list, item.to);
    }
    return list.slice(0, 300);
  }, [listing.items]);

  const defaultBox = (scope !== "all" ? boxOf(scope) : undefined) ?? (boxes ?? []).find((box) => box.isDefault) ?? (boxes ?? [])[0];

  function goTo(next: Folder) {
    if (sameFolder(folder, next)) return;
    setFolder(next);
    setReading(null);
    setOpen((current) => (current?.kind === "compose" ? current : null));
    setFound(null);
    setSearch("");
    if (next.kind === "standard" && SPECTRA_HELD.has(next.id) && !["sentitems", "drafts"].includes(next.id)) setChip(null);
  }

  function changeScope(next: string) {
    if (next === scope) return;
    setScope(next);
    setReading(null);
    setOpen((current) => (current?.kind === "compose" ? current : null));
    setFound(null);
    setSearch("");
    if (folder.kind === "own") setFolder({ kind: "standard", id: "inbox" });
  }

  /** Shows an email in the pane: one being written joins the tabs, one being read takes the reading tab. */
  function show(next: Open) {
    if (next?.kind === "compose") setDrafts((current) => (current.includes(next.id) ? current : [...current, next.id].slice(-MAX_DRAFTS)));
    else if (next) setReading(next);
    setOpen(next);
  }

  /** Closes an email being written; the pane goes back to Mail (what was being read). */
  function closeDraft(id: Id<"emailEnvelopes">) {
    setDrafts((current) => current.filter((entry) => entry !== id));
    setBlanks((current) => (current.has(id) ? new Set([...current].filter((entry) => entry !== id)) : current));
    setOpen((current) => (current?.kind === "compose" && current.id === id ? reading : current));
  }

  function markBlank(id: Id<"emailEnvelopes">, blank: boolean) {
    setBlanks((current) => {
      if (current.has(id) === blank) return current;
      const next = new Set(current);
      if (blank) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function write() {
    // A new email nobody has written in yet is the one to open again.
    const untouched = [...drafts].reverse().find((id) => blanks.has(id));
    if (untouched) {
      show({ kind: "compose", id: untouched });
      return;
    }
    try {
      const id = await createEmail({ bodyHtml: signatureHtml(defaultBox), ...(defaultBox ? { connectionId: defaultBox.connectionId } : {}) });
      show({ kind: "compose", id });
    } catch (error) {
      toast.error(words(error));
    }
  }

  function leave(ids: readonly string[]) {
    setLeaving((current) => new Set([...current, ...ids]));
    window.setTimeout(() => {
      const gone = new Set(ids);
      setListing((current) => ({ ...current, items: current.items.filter((item) => !gone.has(item.id)) }));
      setFound((current) => current?.filter((item) => !gone.has(item.id)) ?? null);
      setLeaving((current) => new Set([...current].filter((id) => !gone.has(id))));
      setSelected((current) => new Set([...current].filter((id) => !gone.has(id))));
    }, LEAVE_MS);
  }

  /** The next email in the list, to read after this one goes. */
  function after(id: string) {
    const index = shown.findIndex((item) => item.id === id);
    const next = shown[index + 1] ?? shown[index - 1];
    return next && next.id !== id ? ({ kind: "mail", id: next.id, connectionId: next.connectionId } as const) : null;
  }

  const patchItem = (id: string, patch: Partial<MailSummary>) => {
    setListing((current) => ({ ...current, items: current.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
    setFound((current) => current?.map((item) => (item.id === id ? { ...item, ...patch } : item)) ?? null);
  };

  /** Where an email goes back to when a move is undone. */
  const origin = (): MoveTarget => (folder.kind === "own" ? { folderId: folder.folderId } : standard && standard !== "scheduled" && standard !== "starred" ? standard : "inbox");

  async function moveAway(items: MailSummary[], to: MoveTarget, done: string) {
    if (!items.length) return;
    const openId = open?.kind === "mail" ? open.id : null;
    const nextOpen = openId && items.some((item) => item.id === openId) ? after(items[items.length - 1]!.id) : undefined;
    const moved = await Promise.allSettled(items.map(async (item) => ({ item, id: await moveMessage(item.connectionId, item.id, to) })));
    const ok = moved.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const failed = moved.find((result): result is PromiseRejectedResult => result.status === "rejected");
    leave(ok.map((entry) => entry.item.id));
    if (nextOpen !== undefined) {
      if (nextOpen && !items.some((item) => item.id === nextOpen.id)) show(nextOpen);
      else {
        setReading(null);
        setOpen(null);
      }
    }
    if (failed) toast.error(words(failed.reason));
    if (!ok.length) return;
    const back = origin();
    toast(ok.length > 1 ? `${done}: ${ok.length} emails` : done, {
      action: {
        label: "Undo",
        onClick: () =>
          void Promise.all(ok.map((entry) => moveMessage(entry.item.connectionId, entry.id, back)))
            .then(() => load(true))
            .catch((error) => toast.error(words(error))),
      },
    });
  }

  async function toggleStar(items: MailSummary[], flagged?: boolean) {
    const value = flagged ?? !items.every((item) => item.flagged);
    for (const item of items) patchItem(item.id, { flagged: value });
    const results = await Promise.allSettled(items.map((item) => setFlag(item.connectionId, item.id, value)));
    const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) {
      for (const item of items) patchItem(item.id, { flagged: item.flagged });
      toast.error(words(failed.reason));
    } else if (standard === "starred" && !value) leave(items.map((item) => item.id));
  }

  async function markRead(items: MailSummary[], read: boolean) {
    for (const item of items) patchItem(item.id, { unread: !read });
    const results = await Promise.allSettled(items.map((item) => setRead(item.connectionId, item.id, read)));
    const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    // An email the provider did not change shows as it was, and is not counted.
    items.forEach((item, index) => {
      if (results[index]!.status === "rejected") patchItem(item.id, { unread: item.unread });
    });
    if (failed) toast.error(words(failed.reason));
    const changed = items.filter((_, index) => results[index]!.status === "fulfilled");
    for (const box of readable) {
      const change = changed.filter((item) => item.connectionId === box.connectionId && item.unread === read).length;
      if (change) void noteUnread({ mailboxId: box.id, unread: Math.max(0, box.unread + (read ? -change : change)) }).catch(() => undefined);
    }
  }

  async function act(action: ReaderAction, message: MailMessage) {
    const box = boxOf(message.connectionId);
    try {
      if (action === "reply" || action === "replyAll" || action === "forward") {
        // An email that asks for replies elsewhere (Reply-To) gets them there.
        const answerTo = { ...message, from: message.replyTo[0] ?? message.from };
        const people = replyRecipients(answerTo, box?.address ?? "", action);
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
        show({ kind: "compose", id });
        return;
      }
      if (action === "unread") {
        await markRead([message], false);
        setReading(null);
        setOpen(null);
        toast("Marked unread");
        return;
      }
      if (action === "star") {
        await toggleStar([message], !message.flagged);
        return;
      }
      if (action === "archive") await moveAway([message], "archive", "Archived");
      else if (action === "delete") await moveAway([message], "deleteditems", "Moved to Trash");
      else if (action === "junk") await moveAway([message], "junkemail", "Moved to Junk");
      else if (action === "restore") await moveAway([message], "inbox", "Moved to Inbox");
    } catch (error) {
      toast.error(words(error));
    }
  }

  /** The answer that is ready becomes a draft of theirs, open to change and send. */
  async function takeReply(reply: ReadyReply, message: MailMessage) {
    try {
      const { emailId } = await openReply({ id: reply.id, quoteHtml: cleanEmail(message.html, { showImages: false }).html.slice(0, 200_000) });
      show({ kind: "compose", id: emailId });
    } catch (error) {
      toast.error(words(error));
    }
  }

  function quick(action: QuickAction, item: MailSummary) {
    if (action === "archive") void moveAway([item], "archive", "Archived");
    else if (action === "delete") void moveAway([item], standard === "deleteditems" ? "inbox" : "deleteditems", standard === "deleteditems" ? "Moved to Inbox" : "Moved to Trash");
    else if (action === "star") void toggleStar([item]);
    else void markRead([item], item.unread);
  }

  function pick(item: MailSummary, range: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (range && lastPicked.current) {
        const from = shown.findIndex((entry) => entry.id === lastPicked.current);
        const to = shown.findIndex((entry) => entry.id === item.id);
        if (from >= 0 && to >= 0) for (const entry of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(entry.id);
      } else if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    lastPicked.current = item.id;
  }

  function bulk(action: "archive" | "delete" | "read" | "unread" | "star") {
    const items = shown.filter((item) => selected.has(item.id));
    if (action === "archive") void moveAway(items, "archive", "Archived");
    else if (action === "delete") void moveAway(items, "deleteditems", "Moved to Trash");
    else if (action === "star") void toggleStar(items);
    else void markRead(items, action === "read");
    if (action === "read" || action === "unread" || action === "star") setSelected(new Set());
  }

  function sent(id: Id<"emailEnvelopes">, scheduled: boolean, sendAt: number) {
    closeDraft(id);
    const undo = {
      label: "Undo",
      onClick: () =>
        void unsend({ id })
          .then(() => {
            setFolder({ kind: "standard", id: "drafts" });
            show({ kind: "compose", id });
          })
          .catch((error) => toast.error(words(error))),
    };
    if (scheduled) toast.success(`Scheduled for ${sendLabel(sendAt)}`, { action: undo });
    else toast("Sending…", { duration: Math.max(3_000, sendAt - Date.now()), action: undo });
  }

  // The keys Outlook and Gmail share: J and K to move, E to archive, # to delete, R to reply, S to star.
  const keyState = useRef({ shown, open, standard });
  keyState.current = { shown, open, standard };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']") || target.isContentEditable)) return;
      if (!target?.closest(".mail-app")) return;
      const { shown: list, open: current } = keyState.current;
      const index = current?.kind === "mail" ? list.findIndex((item) => item.id === current.id) : -1;
      const item = index >= 0 ? list[index] : undefined;
      const go = (step: number) => {
        const next = list[Math.max(0, Math.min(list.length - 1, index + step))];
        if (next) show({ kind: "mail", id: next.id, connectionId: next.connectionId });
      };
      if (event.key === "j" || event.key === "ArrowDown") go(1);
      else if (event.key === "k" || event.key === "ArrowUp") go(index < 0 ? 1 : -1);
      else if (event.key === "Escape") {
        if (selected.size) setSelected(new Set());
        else return;
      } else if (!item) return;
      else if (event.key === "e") void moveAway([item], "archive", "Archived");
      else if (event.key === "#" || event.key === "Delete") void moveAway([item], "deleteditems", "Moved to Trash");
      else if (event.key === "s") void toggleStar([item]);
      else if (event.key === "u") void markRead([item], item.unread);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.size]);

  const commands: BarCommand[] = [
    { id: "write", command: "mail.write", icon: "edit", label: "New email", pinned: true, onSelect: () => void write() },
    { id: "refresh", icon: "retry", label: "Check for new mail", labelPolicy: "never", disabled: !readable.length, onSelect: () => void load(true) },
    { id: "settings", icon: "settings", label: "Mail settings", labelPolicy: "never", onSelect: () => setSettings(true) },
  ];

  const noAccounts = boxes !== undefined && boxes.length === 0;
  const chosen = scope === "all" ? null : boxOf(scope);
  const folderName = folder.kind === "own" ? folder.name : STANDARD.find((entry) => entry.id === folder.id)!.name;
  const scopeName = chosen ? chosen.nickname : (boxes?.length ?? 0) > 1 ? "All accounts" : boxes?.[0]?.nickname;
  const unreadHere = standard === "inbox" ? readable.reduce((sum, box) => sum + box.unread, 0) : 0;
  const outgoing = standard === "sentitems" || standard === "drafts";
  const canArchive = standard !== "archive" && standard !== "deleteditems" && standard !== "sentitems" && standard !== "drafts";
  const chips: { id: Chip; label: string; icon?: IconName }[] = !providerFolder
    ? []
    : [
        ...(sortingOn && standard === "inbox" ? [{ id: "needs" as const, label: "Needs you", icon: "needsYou" as const }] : []),
        { id: "unread", label: "Unread" },
        ...(standard !== "starred" ? [{ id: "flagged" as const, label: "Starred", icon: "star" as const }] : []),
        { id: "attachments", label: "Has files", icon: "attach" },
        ...(schools.size && !outgoing ? [{ id: "school" as const, label: "From school", icon: "school" as const }] : []),
        ...(!outgoing ? [{ id: "people" as const, label: "From people", icon: "person" as const }] : []),
      ];

  const sideCounts = {
    inbox: readable.reduce((sum, box) => sum + box.unread, 0),
    drafts: counts?.drafts ?? 0,
    scheduled: counts?.scheduled ?? 0,
    junkemail: readable.reduce((sum, box) => sum + (folders[box.connectionId]?.list.find((entry) => entry.well === "junkemail")?.unread ?? 0), 0),
    failed: (counts?.failed ?? 0) > 0,
  };

  const openEnvelope = (row: EnvelopeWire) => show(row.state === "sent" ? { kind: "sent", id: row.id } : { kind: "compose", id: row.id });
  const openId = open?.kind === "mail" || open?.kind === "sent" || open?.kind === "compose" ? open.id : null;

  const elsewhere = outlookKeptElsewhere(inScope);
  const providerList =
    listing.error && !shown.length ? (
      <Empty
        icon="problem"
        title="Couldn't open your mail"
        tone="warn"
        action={
          <Button variant="secondary" onClick={() => void load(false)}>
            Try again
          </Button>
        }
      >
        {listing.error}
      </Empty>
    ) : (listing.loading && !listing.items.length) || (searching && !found) ? (
      <MailGhost />
    ) : !shown.length ? (
      envelopeFolder && envelopes?.length ? null : standard === "inbox" && !found && !chip && elsewhere ? (
        <Empty
          icon="outlook"
          title="No emails in this Outlook account"
          action={
            <Button variant="secondary" onClick={() => goConnect("microsoft")}>
              <Icon name="outlook" />
              Add another Outlook account
            </Button>
          }
        >
          {elsewhere.address} is a Gmail address, so its emails arrive in Gmail and this Microsoft account&apos;s own inbox stays empty.
        </Empty>
      ) : (
        <Empty
          icon={found ? "search" : chip ? "filter" : standard === "inbox" ? "done" : "inbox"}
          title={found ? "No emails match" : chip ? "Nothing matches this filter" : standard === "inbox" ? "All caught up" : `Nothing in ${folderName}`}
        >
          {found ? "Try other words." : chip ? "Click the filter again to see everything." : (standard && EMPTY_FOLDER[standard]) ?? "Emails you move to this folder show up here."}
        </Empty>
      )
    ) : (
      <>
        <MailRows
          items={shown}
          now={now}
          boxOf={boxOf}
          showAccount={readable.length > 1 && folder.kind !== "own"}
          outgoing={outgoing}
          openId={open?.kind === "mail" ? open.id : null}
          selected={selected}
          leaving={leaving}
          needs={needs}
          ready={readyIds}
          canArchive={canArchive}
          onOpen={(item) => show({ kind: "mail", id: item.id, connectionId: item.connectionId })}
          onSelect={pick}
          onQuick={quick}
        />
        {hasMore ? (
          <div ref={moreRef} className="mail-more">
            <Button variant="ghost" disabled={listing.loading} onClick={() => void load(true, true)}>
              {listing.loading ? "Loading…" : "Show older emails"}
            </Button>
          </div>
        ) : null}
      </>
    );

  const envelopeList = envelopeFolder ? (
    envelopes === undefined ? (
      <MailGhost />
    ) : envelopes.length ? (
      <EnvelopeRows rows={envelopes} now={now} openId={openId} boxOf={boxOf} onOpen={openEnvelope} />
    ) : standard === "scheduled" ? (
      <Empty icon="clock" title="Nothing scheduled">
        Open the menu next to Send and pick a time to have an email go later.
      </Empty>
    ) : standard === "drafts" && !targets.length ? (
      <Empty icon="edit" title="No drafts" action={<NewDraftButton onWrite={() => void write()} />}>
        Emails you start and don&apos;t send wait here.
      </Empty>
    ) : null
  ) : null;

  let list: React.ReactNode;
  if (noAccounts && standard !== "drafts" && standard !== "scheduled") list = <ConnectHero />;
  else if (standard === "scheduled") list = envelopeList;
  else if (envelopeFolder && targets.length && !found) {
    const writtenTitle = standard === "drafts" ? "Written in Spectra" : "Sent from Spectra";
    const providerTitle = standard === "drafts" ? `In ${readable.length > 1 ? "your accounts" : readable[0]?.provider === "google" ? "Gmail" : "Outlook"}` : "In your accounts";
    list = (
      <>
        {envelopes?.length ? <ListSection title={writtenTitle}>{envelopeList}</ListSection> : null}
        {envelopes?.length && shown.length ? <ListSection title={providerTitle}>{providerList}</ListSection> : providerList}
      </>
    );
  } else if (envelopeFolder && !targets.length) list = envelopeList ?? providerList;
  else list = providerList;

  const side = (
    <MailSide
      boxes={boxes ?? []}
      scope={scope}
      folder={folder}
      folders={folders}
      counts={sideCounts}
      collapsed={folded && !phone}
      onScope={changeScope}
      onFolder={(next) => {
        setSideUp(false);
        if (single) setOpen(null);
        goTo(next);
      }}
      onWrite={() => void write()}
      // Without the room for it there is nothing to unfold.
      onCollapse={single ? undefined : setCollapsed}
      onSettings={() => {
        setSideUp(false);
        setSettings(true);
      }}
      onRetryFolders={(connectionId) =>
        setFolders((current) => {
          const next = { ...current };
          delete next[connectionId];
          return next;
        })
      }
    />
  );

  return (
    <div className="mail-app spectra-wave-y relative flex h-full min-h-0 overflow-hidden text-[var(--text-primary)]" data-open={open ? true : undefined}>
      <div className="cal-page mail-page flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-spectra-app-surface="true">
        <div className="cal-head">
          <PageHeader title="Mail" commands={commands} barLabel="Mail commands" />
        </div>
        <div ref={frameRef} className="mail-frame" data-side={folded ? "closed" : "open"} data-single={single || undefined} data-settled={settled || undefined}>
          {phone ? (
            <>
              {open ? null : <PhonePanelTab id="mailboxes" icon="inbox" title="Mailboxes" open={sideUp} onOpen={() => setSideUp(true)} />}
              <BottomSheet open={sideUp} onOpenChange={setSideUp} label="Mailboxes" tall>
                {side}
              </BottomSheet>
            </>
          ) : (
          <div className="mail-side-shell" data-spectra-section="mailboxes">
            {folded ? null : <PanelResizer target={frameRef} variable="--mail-side-open" storageKey="spectra.mail.sideWidth" min={208} max={380} initial={252} label="Resize mailboxes" />}
            {side}
          </div>
          )}

          <section className="mail-sheet" data-spectra-section="mail" data-open={open ? true : undefined}>
            <div className="mail-list-col">
              <PanelResizer target={frameRef} variable="--mail-list-width" storageKey="spectra.mail.listWidth" min={300} max={680} initial={400} label="Resize email list" />
              <header className="mail-list-head">
                <div className="mail-list-title">
                  <h2>{found ? `Results for “${search.trim()}”` : folderName}</h2>
                  <span>
                    {scopeName ?? ""}
                    {unreadHere ? `${scopeName ? ", " : ""}${unreadHere} unread` : ""}
                  </span>
                </div>
                {(readable.length && providerFolder) || (chips.length && readable.length) ? (
                  <div className="mail-list-tools">
                    {readable.length && providerFolder ? (
                      <SearchField value={search} onChange={setSearch} label="Search mail" placeholder={`Search ${scopeName ?? "mail"}`} className="mail-search" />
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
                  </div>
                ) : null}
              </header>
              {selected.size ? <BulkBar count={selected.size} canArchive={canArchive} onAction={bulk} onClear={() => setSelected(new Set())} /> : null}

              <div className="mail-list-scroll">
                <MailAsk boxes={boxes ?? []} />
                {list}
              </div>
            </div>

            <div className="mail-pane">
              {single && open ? (
                <button type="button" className="mail-back" onClick={putAway}>
                  <Icon name="arrowLeft" size={18} />
                  <span>{found ? "Results" : folderName}</span>
                </button>
              ) : null}
              <div className="mail-pane-scroll">
                {drafts.map((id) => (
                  <div key={id} className="mail-pane-slot" hidden={!(open?.kind === "compose" && open.id === id)}>
                    <MailCompose
                      id={id}
                      boxes={boxes ?? []}
                      known={known}
                      onClose={() => closeDraft(id)}
                      onBlank={markBlank}
                      onTitle={(draftId, title) => setTitles((current) => (current[draftId] === title ? current : { ...current, [draftId]: title }))}
                      onSent={sent}
                    />
                  </div>
                ))}
                {open?.kind === "sent" ? (
                  <SentEmail key={open.id} id={open.id} boxOf={boxOf} />
                ) : open?.kind === "mail" ? (
                  (() => {
                    const summary = shown.find((item) => item.id === open.id) ?? listing.items.find((item) => item.id === open.id);
                    return summary ? (
                      <MailReader
                        key={summary.id}
                        summary={summary}
                        box={boxOf(summary.connectionId)}
                        where={found ? null : folder.kind === "standard" && folder.id !== "scheduled" ? folder.id : null}
                        folders={(folders[summary.connectionId]?.list ?? []).filter((entry) => !entry.well)}
                        onAction={(action, message) => void act(action, message)}
                        onMove={(message, to, name) => void moveAway([message], to, `Moved to ${name}`)}
                        ready={(replies ?? []).find((reply) => reply.messageId === summary.id)}
                        onUseReply={(reply, message) => void takeReply(reply, message)}
                        onDropReply={(reply) => void dismissReply({ id: reply.id }).catch((error) => toast.error(words(error)))}
                        onRead={(id) => {
                          patchItem(id, { unread: false });
                          const box = boxOf(summary.connectionId);
                          if (box && box.unread > 0) void noteUnread({ mailboxId: box.id, unread: box.unread - 1 }).catch(() => undefined);
                        }}
                      />
                    ) : null;
                  })()
                ) : open ? null : (
                  <BlankPane
                    onWrite={() => void write()}
                    selected={selected.size}
                    hint={noAccounts ? "Write an email now. It waits in Drafts until you connect an account." : shown.length || envelopes?.length ? "Choose an email to read it." : "Nothing open."}
                  />
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
      <MailTabs
        home={{ title: found ? "Search" : folderName, on: open?.kind !== "compose" }}
        drafts={drafts.map((id) => ({ id, title: titles[id] ?? "New email", on: open?.kind === "compose" && open.id === id }))}
        onHome={() => setOpen(reading)}
        onDraft={(id) => setOpen({ kind: "compose", id })}
        onCloseDraft={closeDraft}
        onWrite={() => void write()}
      />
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

function SentEmail({ id, boxOf }: { id: Id<"emailEnvelopes">; boxOf: (connectionId: string) => MailboxWire | undefined }) {
  const look = useThemeLook();
  const row = useQuery(api.mail.envelope, useAuthedArgs({ id }, "account"));
  const html = useMemo(() => (row ? cleanEmail(row.bodyHtml || "<p></p>", { showImages: true }).html : ""), [row]);
  if (row === undefined) return <div className="mail-body-ghost" aria-busy />;
  if (row === null) return <div className="mail-reader-note">This email isn&apos;t here any more.</div>;
  const box = row.connectionId ? boxOf(row.connectionId) : undefined;
  const people = [...row.to, ...row.cc, ...row.bcc];
  return (
    <article className="mail-reader" style={{ "--box-ink": boxInk(box?.colour) } as React.CSSProperties}>
      <div className="mail-read">
        <header className="mail-read-head">
          <h2 className="mail-read-subject">{row.subject || "(no subject)"}</h2>
          <div className="mail-read-tags">
            {box ? (
              <span className="mail-read-tag is-account" title={box.address}>
                <ProviderMark provider={box.provider} size={12} />
                {boxName(box)}
              </span>
            ) : null}
            <span className="mail-read-tag is-quiet">Sent from Spectra</span>
          </div>
        </header>
        <section className="mail-letter">
          <div className="mail-letter-head">
            <Avatar person={box ? { address: box.address } : null} size={42} />
            <div className="mail-letter-who">
              <p className="mail-letter-from">
                <b>{box?.address ?? "Your account"}</b>
              </p>
              <p className="mail-letter-to is-static">to {people.map(recipientLabel).join(", ") || "no one"}</p>
            </div>
            <div className="mail-letter-side">
              <time className="mail-letter-time">{row.sentAt ? sendLabel(row.sentAt) : ""}</time>
            </div>
          </div>
          <div className="mail-letter-body">
            <EmailFrame
              html={`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;color:${look.text}}body{padding:4px 0 28px;font:14.5px/1.6 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}</style></head><body>${html}</body></html>`}
              title={row.subject}
              look={look}
            />
            {plainWords(row.bodyHtml) ? null : <p className="mail-reader-note is-inline">This email had no words, only what it carried.</p>}
          </div>
          {row.attachments.length ? (
            <section className="mail-files" aria-label="What it carried">
              <header className="mail-files-head">
                <b>
                  {row.attachments.length} {row.attachments.length === 1 ? "artifact" : "artifacts"}
                </b>
              </header>
              <ul>
                {row.attachments.map((entry) => (
                  <li key={entry.workId} className="mail-file">
                    <span className="mail-file-open">
                      <span className="mail-file-face">
                        <Icon name="document" size={22} />
                      </span>
                      <span className="mail-file-words">
                        <b>{entry.title}</b>
                        <span>From your Library</span>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </section>
      </div>
    </article>
  );
}

function ConnectHero() {
  return (
    <Empty
      icon="mail"
      title="Bring your email here"
      action={
        <span className="mail-empty-actions">
          <Button variant="secondary" onClick={() => goConnect("microsoft")}>
            <Icon name="outlook" size={16} />
            Connect Outlook
          </Button>
          <Button variant="secondary" onClick={() => goConnect("google")}>
            <Icon name="google" size={16} />
            Connect Gmail
          </Button>
        </span>
      }
    >
      Read, reply and file your Outlook and Gmail mail here, together or one account at a time.
    </Empty>
  );
}

/** The reading pane with nothing open: what to do, quietly, as Outlook says it. */
function BlankPane({ hint, selected, onWrite }: { hint: string; selected: number; onWrite: () => void }) {
  return (
    <div className="mail-pane-empty">
      <span className="mail-pane-empty-mark" aria-hidden>
        <Icon name="mail" size={26} />
      </span>
      <p>{selected ? `${selected} selected. Use the tools above the list.` : hint}</p>
      <Button variant="secondary" onClick={onWrite}>
        <Icon name="edit" size={16} />
        New email
      </Button>
    </div>
  );
}

/**
 * Mail's row of tabs, in the row along the top of the page as the Library's:
 * Mail itself (the list and what is being read), then each email being
 * written, then "+" for a new one. It never goes away, so writing is one
 * click from anywhere in Mail.
 */
function MailTabs({
  home,
  drafts,
  onHome,
  onDraft,
  onCloseDraft,
  onWrite,
}: {
  home: { title: string; on: boolean };
  drafts: { id: Id<"emailEnvelopes">; title: string; on: boolean }[];
  onHome: () => void;
  onDraft: (id: Id<"emailEnvelopes">) => void;
  onCloseDraft: (id: Id<"emailEnvelopes">) => void;
  onWrite: () => void;
}) {
  // The slot is the shell's, found after the first commit so the server's tree and the browser's agree.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById("spectra-shell-tab-slot")), []);
  if (!slot) return null;
  return createPortal(
    <nav className="flex h-full min-w-0 flex-1 items-center overflow-hidden" aria-label="Mail tabs">
      <div className="spectra-studio-tab-scroller inline-flex w-max max-w-full items-center gap-1.5 overflow-x-auto pr-1">
        <div className={railTabClass(home.on)}>
          <button type="button" className={RAIL_TAB_BODY} aria-current={home.on ? "page" : undefined} onClick={onHome}>
            <Icon name="mail" size={14} className="shrink-0 text-[var(--text-secondary)]" />
            <span className="min-w-0 flex-1 truncate text-left">{home.title}</span>
          </button>
        </div>
        {drafts.map((entry) => (
          <div key={entry.id} className={railTabClass(entry.on)}>
            <button type="button" className={RAIL_TAB_BODY} aria-current={entry.on ? "page" : undefined} onClick={() => onDraft(entry.id)}>
              <Icon name="edit" size={14} className="shrink-0 text-[var(--text-secondary)]" />
              <span className="min-w-0 flex-1 truncate text-left">{entry.title}</span>
            </button>
            <button type="button" className={RAIL_TAB_CLOSE} aria-label={`Close ${entry.title}`} onClick={() => onCloseDraft(entry.id)}>
              <Icon name="close" size={12} />
            </button>
          </div>
        ))}
        <button type="button" className={RAIL_ADD} aria-label="New email" title="New email" onClick={onWrite}>
          <Icon name="add" size={14} />
        </button>
      </div>
    </nav>,
    slot,
  );
}
