"use client";

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { MailboxWire } from "../../../../../convex/mail";
import { goConnect } from "../connect-mail";
import { boxInk } from "../ink";
import { useGmailReadOffered } from "../use-gmail-read-offered";
import type { MailFolder, WellKnown } from "../mail-types";
import { ProviderMark, boxName } from "./provider-mark";

/*
 * Mail's sidebar, as Apple Mail and Outlook keep it: which accounts are shown
 * (all of them, or one) in a menu on top, then the same folders for every
 * account, whatever its provider calls them. With one account chosen, its own
 * folders or labels follow. Folded, it is a rail of icons with the counts as
 * dots. A folder the chosen account can't open is greyed, with why.
 */

export type Standard = WellKnown | "scheduled";

export type Folder = { kind: "standard"; id: Standard } | { kind: "own"; connectionId: string; folderId: string; name: string };

export const STANDARD: { id: Standard; name: string; icon: IconName }[] = [
  { id: "inbox", name: "Inbox", icon: "inbox" },
  { id: "starred", name: "Starred", icon: "star" },
  { id: "drafts", name: "Drafts", icon: "edit" },
  { id: "scheduled", name: "Scheduled", icon: "clock" },
  { id: "sentitems", name: "Sent", icon: "send" },
  { id: "archive", name: "Archive", icon: "archive" },
  { id: "junkemail", name: "Junk", icon: "problem" },
  { id: "deleteditems", name: "Trash", icon: "trash" },
];

/** Folders written in Spectra open whatever the account can read. */
export const SPECTRA_HELD: ReadonlySet<Standard> = new Set(["drafts", "scheduled", "sentitems"]);

export const sameFolder = (a: Folder, b: Folder) =>
  a.kind === b.kind && (a.kind === "standard" ? a.id === (b as typeof a).id : a.connectionId === (b as typeof a).connectionId && a.folderId === (b as typeof a).folderId);

export function MailSide({
  boxes,
  scope,
  folder,
  folders,
  counts,
  collapsed,
  onScope,
  onFolder,
  onWrite,
  onCollapse,
  onSettings,
  onRetryFolders,
}: {
  boxes: MailboxWire[];
  scope: string;
  folder: Folder;
  folders: Record<string, { list: MailFolder[]; error?: string } | undefined>;
  counts: Partial<Record<Standard, number>> & { failed?: boolean };
  collapsed: boolean;
  onScope: (scope: string) => void;
  onFolder: (folder: Folder) => void;
  onWrite: () => void;
  onCollapse?: (collapsed: boolean) => void;
  onSettings: () => void;
  onRetryFolders: (connectionId: string) => void;
}) {
  const chosen = scope === "all" ? null : (boxes.find((box) => box.connectionId === scope) ?? null);
  const readsNone = chosen ? chosen.state !== "active" : boxes.length > 0 && boxes.every((box) => box.state !== "active");
  const own = chosen ? (folders[chosen.connectionId]?.list ?? []).filter((entry) => !entry.well) : [];
  const folderError = chosen ? folders[chosen.connectionId]?.error : undefined;
  // The account that needs a hand: the chosen one, or in All accounts any one Spectra can't read,
  // so a Gmail that only sends never hides behind an Outlook inbox that reads fine.
  const stuck = chosen ?? boxes.find((box) => box.state !== "active") ?? null;
  // Signing in again only helps where Google lets Spectra ask to read.
  const gmailRead = useGmailReadOffered(stuck?.state === "send_only");
  const why = stuck?.state === "send_only" ? gmailRead ? "Reconnect this Gmail to read it here" : "Google hasn't approved reading Gmail here yet" : stuck?.state === "needs_permission" ? "Reconnect to reach this mailbox" : "Connect Outlook or Gmail to read mail here";

  const rows = STANDARD.map((entry) => {
    const off = readsNone && !SPECTRA_HELD.has(entry.id);
    const count = counts[entry.id] ?? 0;
    const on = folder.kind === "standard" && folder.id === entry.id;
    return { ...entry, off, count, on, alert: entry.id === "drafts" && counts.failed };
  });

  return (
    <nav className="mail-side" data-collapsed={collapsed || undefined} aria-label="Mailboxes">
      <div className="mail-side-top">
        <AccountMenu boxes={boxes} chosen={chosen} collapsed={collapsed} onScope={onScope} onSettings={onSettings} />
        {onCollapse ? <Tooltip label={collapsed ? "Show mailboxes" : "Hide mailboxes"} side="right">
          <button type="button" className="mail-side-fold" aria-label={collapsed ? "Show mailboxes" : "Hide mailboxes"} aria-expanded={!collapsed} onClick={() => onCollapse(!collapsed)}>
            <Icon name="sidebar" size={16} />
          </button>
        </Tooltip> : null}
      </div>

      <Tooltip label="New email" side="right" disabled={!collapsed} className="flex">
        <button type="button" className="mail-new" onClick={onWrite} data-spectra-target="mail.write">
          <Icon name="edit" size={16} />
          <span>New email</span>
        </button>
      </Tooltip>

      <ul className="mail-folders" aria-label="Folders">
        {rows.map((row) => (
          <li key={row.id}>
            <Tooltip label={row.off ? `${row.name}: ${why}` : row.name} side="right" disabled={!collapsed && !row.off} className="flex">
              <button
                type="button"
                className="mail-folder"
                data-on={row.on || undefined}
                data-off={row.off || undefined}
                aria-current={row.on ? "page" : undefined}
                aria-disabled={row.off || undefined}
                onClick={() => !row.off && onFolder({ kind: "standard", id: row.id })}
              >
                <Icon name={row.icon} size={16} className="mail-folder-icon" />
                <span className="mail-folder-name">{row.name}</span>
                {row.alert ? <span className="mail-folder-alert" aria-label="Something couldn't be sent" /> : null}
                {row.count ? (
                  <span key={row.count} className="mail-folder-count" data-quiet={row.id !== "inbox" || undefined}>
                    {row.count > 999 ? "999+" : row.count}
                  </span>
                ) : null}
              </button>
            </Tooltip>
          </li>
        ))}
      </ul>

      {stuck && stuck.state !== "active" ? (
        <div className="mail-side-note" data-tone="warn">
          <b>{stuck.state === "send_only" ? "Sending only" : "Can't reach this mailbox"}</b>
          <span>
            {stuck.state === "send_only"
              ? gmailRead
                ? `Spectra sends from ${chosen ? "this Gmail" : stuck.address} but can't read it yet. Reconnect it and allow reading mail to bring its inbox here.`
                : `Spectra sends from ${chosen ? "this Gmail" : stuck.address}. Google is still reviewing Spectra for reading Gmail; its inbox can come here once that's done.`
              : `Microsoft or Google stopped letting Spectra into ${chosen ? "this mailbox" : stuck.address}.`}
          </span>
          {stuck.state !== "send_only" || gmailRead ? (
            <button type="button" onClick={() => goConnect(stuck.provider, stuck.connectionId)}>
              Reconnect
            </button>
          ) : null}
        </div>
      ) : null}

      {chosen && folderError ? (
        <div className="mail-side-note" data-tone="warn">
          <span>{folderError}</span>
          <button type="button" onClick={() => onRetryFolders(chosen.connectionId)}>
            Try again
          </button>
        </div>
      ) : null}

      {own.length ? (
        <OwnFolders
          title={chosen?.provider === "google" ? "Labels" : "Folders"}
          list={own}
          ink={boxInk(chosen?.colour)}
          current={folder}
          collapsed={collapsed}
          onPick={(entry) => onFolder({ kind: "own", connectionId: chosen!.connectionId, folderId: entry.id, name: entry.name })}
        />
      ) : null}
    </nav>
  );
}

/** "All accounts" or one of them, with each one's unread count; then adding and managing accounts. */
function AccountMenu({
  boxes,
  chosen,
  collapsed,
  onScope,
  onSettings,
}: {
  boxes: MailboxWire[];
  chosen: MailboxWire | null;
  collapsed: boolean;
  onScope: (scope: string) => void;
  onSettings: () => void;
}) {
  const unreadAll = boxes.reduce((sum, box) => sum + (box.state === "active" ? box.unread : 0), 0);
  const title = chosen ? boxName(chosen) : boxes.length ? "All accounts" : "Mail";
  const detail = chosen ? chosen.address : boxes.length ? `${boxes.length} ${boxes.length === 1 ? "account" : "accounts"}` : "No account yet";
  return (
    <DropdownMenu>
      <Tooltip label={`${title}: change accounts`} side="right" disabled={!collapsed} className="flex min-w-0 flex-1">
        <DropdownMenuTrigger asChild>
          <button type="button" className="mail-account" aria-label={`Showing ${title}. Change accounts`}>
            <AccountMark box={chosen} boxes={boxes} />
            <span className="mail-account-words">
              <b>{title}</b>
              <span>{detail}</span>
            </span>
            <Icon name="chevronDown" size={14} className="mail-account-caret" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="mail-account-menu">
        {boxes.length ? (
          <>
            <DropdownMenuItem onSelect={() => onScope("all")} className="mail-account-option" data-on={!chosen || undefined}>
              <AccountMark box={null} boxes={boxes} />
              <span className="mail-account-words">
                <b>All accounts</b>
                <span>Every inbox together</span>
              </span>
              {unreadAll ? <span className="mail-folder-count">{unreadAll > 999 ? "999+" : unreadAll}</span> : null}
              {!chosen ? <Icon name="check" size={14} className="mail-account-tick" /> : null}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {boxes.map((box) => (
              <DropdownMenuItem key={box.id} onSelect={() => onScope(box.connectionId)} className="mail-account-option" data-on={chosen?.id === box.id || undefined}>
                <AccountMark box={box} boxes={boxes} />
                <span className="mail-account-words">
                  <b>{boxName(box)}</b>
                  <span>{box.state === "send_only" ? "Sending only" : box.address}</span>
                </span>
                {box.state === "active" && box.unread ? <span className="mail-folder-count">{box.unread > 999 ? "999+" : box.unread}</span> : null}
                {chosen?.id === box.id ? <Icon name="check" size={14} className="mail-account-tick" /> : null}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={() => goConnect("microsoft")} className="mail-account-option is-plain">
          <Icon name="outlook" size={16} />
          Add Outlook
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => goConnect("google")} className="mail-account-option is-plain">
          <Icon name="google" size={16} />
          Add Gmail
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSettings} className="mail-account-option is-plain">
          <Icon name="settings" size={16} />
          Mail settings
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="mail-account-option is-plain">
          <Link href="/connections/accounts">
            <Icon name="people" size={16} />
            Manage accounts
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One account's colour with its provider's mark; all accounts as their colours together. */
export function AccountMark({ box, boxes }: { box: MailboxWire | null; boxes: MailboxWire[] }) {
  if (box)
    return (
      <span className="mail-account-mark" style={{ "--box-ink": boxInk(box.colour) } as CSSProperties} aria-hidden>
        <ProviderMark provider={box.provider} size={16} />
      </span>
    );
  // One mark a provider: two Outlook accounts are still Outlook.
  const shown = [...new Set(boxes.map((entry) => entry.provider))];
  return (
    <span className="mail-account-mark is-all" aria-hidden>
      {shown.length ? (
        shown.map((provider) => (
          <i key={provider}>
            <ProviderMark provider={provider} size={shown.length > 1 ? 13 : 16} />
          </i>
        ))
      ) : (
        <Icon name="mail" size={15} />
      )}
    </span>
  );
}

function OwnFolders({
  title,
  list,
  ink,
  current,
  collapsed,
  onPick,
}: {
  title: string;
  list: MailFolder[];
  ink: string;
  current: Folder;
  collapsed: boolean;
  onPick: (folder: MailFolder) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="mail-own" style={{ "--box-ink": ink } as CSSProperties}>
      <button type="button" className="mail-own-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Icon name="chevronRight" size={12} className="mail-own-caret" />
        {title}
      </button>
      {open ? (
        <ul className="mail-folders">
          {list.map((entry) => {
            const on = current.kind === "own" && current.folderId === entry.id;
            return (
              <li key={entry.id}>
                <Tooltip label={entry.name} side="right" disabled={!collapsed} className="flex">
                  <button type="button" className="mail-folder" data-on={on || undefined} aria-current={on ? "page" : undefined} onClick={() => onPick(entry)}>
                    <Icon name={title === "Labels" ? "bookmark" : "folder"} size={16} className="mail-folder-icon" />
                    <span className="mail-folder-name">{entry.name}</span>
                    {entry.unread ? <span className="mail-folder-count" data-quiet>{entry.unread > 999 ? "999+" : entry.unread}</span> : null}
                  </button>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
