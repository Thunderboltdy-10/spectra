"use client";

import { objectAttrs } from "@/components/ui/spectra-targets";
import type { CSSProperties, ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { EnvelopeWire, MailboxWire } from "../../../../../convex/mail";
import { boxInk } from "../ink";
import type { MailSummary } from "../mail-types";
import { recipientLabel, type Recipient } from "../recipients";
import { dayHeading, listTime, sendLabel } from "../when-words";
import { ProviderMark, boxName } from "./provider-mark";

/*
 * Mail's list, the same for every account: who it's from (or to, in Sent and
 * Drafts) with their initial, the subject, the first words, and what it
 * carries. With every account shown, a dot in the account's colour says whose
 * it is. Resting on a row brings its quick tools; its initial ticks it for
 * acting on many at once.
 */

const HUES = ["blue", "green", "violet", "orange", "red", "yellow"] as const;

/** The same colour for the same person, everywhere in Mail. */
export function personInk(entry: Recipient | null | undefined) {
  const key = (entry?.address ?? "?").toLowerCase();
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `var(--hue-${HUES[hash % HUES.length]})`;
}

export const initialOf = (entry: Recipient | null | undefined) => (entry?.name ?? entry?.address ?? "?").replace(/^[^\p{L}\p{N}]+/u, "").charAt(0).toUpperCase() || "?";

export function Avatar({ person, size = 36, icon }: { person: Recipient | null | undefined; size?: number; icon?: IconName }) {
  return (
    <span className="mail-avatar" style={{ "--person-ink": personInk(person), "--avatar": `${size}px` } as CSSProperties} aria-hidden>
      {icon ? <Icon name={icon} size={Math.round(size * 0.42)} /> : initialOf(person)}
    </span>
  );
}

export type QuickAction = "archive" | "delete" | "star" | "read";

export function MailRows({
  items,
  now,
  boxOf,
  showAccount,
  outgoing,
  openId,
  selected,
  leaving,
  needs,
  ready,
  canArchive,
  onOpen,
  onSelect,
  onQuick,
}: {
  items: MailSummary[];
  now: number;
  boxOf: (connectionId: string) => MailboxWire | undefined;
  showAccount: boolean;
  /** Sent and Drafts: who it went to leads, not who sent it. */
  outgoing: boolean;
  openId: string | null;
  selected: ReadonlySet<string>;
  leaving: ReadonlySet<string>;
  needs: ReadonlySet<string>;
  /** Emails with an answer written and waiting (convex/mailWork.ts). */
  ready?: ReadonlySet<string>;
  canArchive: boolean;
  onOpen: (item: MailSummary) => void;
  onSelect: (item: MailSummary, range: boolean) => void;
  onQuick: (action: QuickAction, item: MailSummary) => void;
}) {
  const picking = selected.size > 0;
  return (
    <ul className="mail-rows" data-picking={picking || undefined}>
      {items.map((item, index) => {
        const heading = dayHeading(item.receivedAt, now);
        const newDay = index === 0 || dayHeading(items[index - 1]!.receivedAt, now) !== heading;
        const box = boxOf(item.connectionId);
        const lead = outgoing ? item.to[0] ?? null : item.from;
        const who = outgoing
          ? item.to.length
            ? `To ${item.to.slice(0, 2).map(recipientLabel).join(", ")}${item.to.length > 2 ? ` and ${item.to.length - 2} more` : ""}`
            : "No one yet"
          : item.from
            ? recipientLabel(item.from)
            : "Unknown sender";
        const on = openId === item.id;
        const ticked = selected.has(item.id);
        return (
          <MailRowShell key={item.id} heading={newDay ? heading : undefined}>
            <li
              className="mail-row"
              {...objectAttrs("email", item.id)}
              data-unread={item.unread || undefined}
              data-on={on || undefined}
              data-ticked={ticked || undefined}
              data-leaving={leaving.has(item.id) || undefined}
              style={{ "--box-ink": boxInk(box?.colour), "--row-index": Math.min(index, 14) } as CSSProperties}
            >
              <button
                type="button"
                className="mail-row-pick"
                role="checkbox"
                aria-checked={ticked}
                aria-label={`Select ${item.subject}`}
                onClick={(event) => onSelect(item, event.shiftKey)}
              >
                <Avatar person={lead} />
                <span className="mail-row-tick" aria-hidden>
                  <Icon name="check" size={14} />
                </span>
              </button>
              <button type="button" className="mail-row-hit" aria-current={on || undefined} onClick={(event) => (picking || event.metaKey || event.ctrlKey ? onSelect(item, event.shiftKey) : onOpen(item))}>
                <span className="mail-row-line">
                  <span className="mail-row-from">{who}</span>
                  <time className="mail-row-time" dateTime={new Date(item.receivedAt).toISOString()}>
                    {listTime(item.receivedAt, now)}
                  </time>
                </span>
                <span className="mail-row-subject">{item.subject}</span>
                <span className="mail-row-snippet">{item.snippet || "No words, only what it carries."}</span>
                {showAccount || item.attachments || item.flagged || needs.has(item.id) || ready?.has(item.id) || item.labels?.length ? (
                  <span className="mail-row-meta">
                    {showAccount && box ? (
                      <span className="mail-row-account" title={box.address}>
                        <ProviderMark provider={box.provider} size={12} />
                        {boxName(box)}
                      </span>
                    ) : null}
                    {ready?.has(item.id) ? (
                      <span className="mail-row-tag" data-tone="ready">
                        <Icon name="reply" size={11} />
                        Reply ready
                      </span>
                    ) : needs.has(item.id) ? (
                      <span className="mail-row-tag" data-tone="needs">
                        <Icon name="needsYou" size={11} />
                        Needs you
                      </span>
                    ) : null}
                    {item.labels?.slice(0, 2).map((label) => (
                      <span key={label} className="mail-row-tag">
                        {label}
                      </span>
                    ))}
                    {item.attachments ? <Icon name="attach" size={13} className="mail-row-mark" aria-label="Has files" /> : null}
                    {item.flagged ? <Icon name="star" size={13} className="mail-row-mark is-star" aria-label="Starred" /> : null}
                  </span>
                ) : null}
              </button>
              <span className="mail-row-quick" role="group" aria-label="Quick actions">
                {canArchive ? <Quick icon="archive" label="Archive" onClick={() => onQuick("archive", item)} /> : null}
                <Quick icon="trash" label="Delete" onClick={() => onQuick("delete", item)} />
                <Quick icon="star" label={item.flagged ? "Unstar" : "Star"} on={item.flagged} onClick={() => onQuick("star", item)} />
                <Quick icon="mail" label={item.unread ? "Mark read" : "Mark unread"} onClick={() => onQuick("read", item)} />
              </span>
            </li>
          </MailRowShell>
        );
      })}
    </ul>
  );
}

function MailRowShell({ heading, children }: { heading?: string; children: ReactNode }) {
  return (
    <>
      {heading ? (
        <li className="mail-day" role="presentation">
          {heading}
        </li>
      ) : null}
      {children}
    </>
  );
}

function Quick({ icon, label, on, onClick }: { icon: IconName; label: string; on?: boolean; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        className="mail-quick"
        aria-label={label}
        data-on={on || undefined}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
      >
        <Icon name={icon} size={15} />
      </button>
    </Tooltip>
  );
}

/** Emails written in Spectra: drafts, scheduled ones, and those sent from an account Spectra can't read. */
export function EnvelopeRows({
  rows,
  now,
  openId,
  boxOf,
  onOpen,
}: {
  rows: EnvelopeWire[];
  now: number;
  openId: string | null;
  boxOf: (connectionId: string) => MailboxWire | undefined;
  onOpen: (row: EnvelopeWire) => void;
}) {
  return (
    <ul className="mail-rows">
      {rows.map((row, index) => {
        const box = row.connectionId ? boxOf(row.connectionId) : undefined;
        const people = [...row.to, ...row.cc, ...row.bcc];
        const waiting = row.state === "scheduled" && row.editingAt !== undefined && (row.sendAt ?? 0) <= now;
        const badge =
          row.state === "failed"
            ? { tone: "error", text: "Couldn't send" }
            : row.state === "sending"
              ? { tone: "info", text: "Sending" }
              : row.state === "scheduled"
                ? { tone: waiting ? "wait" : "info", text: waiting ? "Waiting for you" : `Sends ${sendLabel(row.sendAt ?? now, now)}` }
                : row.state !== "sent" && row.origin === "ai"
                    ? { tone: "quiet", text: "Written by Spectra" }
                    : null;
        const on = openId === row.id;
        return (
          <li
            key={row.id}
            className="mail-row is-envelope"
            data-on={on || undefined}
            style={{ "--box-ink": boxInk(box?.colour), "--row-index": Math.min(index, 14) } as CSSProperties}
          >
            <span className="mail-row-pick" aria-hidden>
              <Avatar person={people[0] ?? null} icon={people.length ? undefined : "edit"} />
            </span>
            <button type="button" className="mail-row-hit" aria-current={on || undefined} onClick={() => onOpen(row)}>
              <span className="mail-row-line">
                <span className="mail-row-from">
                  {people.length ? `To ${people.slice(0, 2).map(recipientLabel).join(", ")}${people.length > 2 ? ` and ${people.length - 2} more` : ""}` : "No one yet"}
                </span>
                <time className="mail-row-time">{listTime(row.updatedAt, now)}</time>
              </span>
              <span className="mail-row-subject">{row.subject || "(no subject)"}</span>
              <span className="mail-row-snippet">{row.preview || (row.replyTo ? `Reply to “${row.replyTo.subject}”` : "Nothing written yet")}</span>
              {badge || row.attachments.length ? (
                <span className="mail-row-meta">
                  {badge ? (
                    <span className="mail-row-tag" data-tone={badge.tone} title={row.state === "failed" ? row.lastError : undefined}>
                      {badge.text}
                    </span>
                  ) : null}
                  {row.attachments.length ? <Icon name="attach" size={13} className="mail-row-mark" aria-label="Carries artifacts" /> : null}
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function ListSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mail-list-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** An empty list says what goes here and offers the one thing to do. */
export function Empty({ icon, title, tone, action, children }: { icon?: IconName; title: string; tone?: "warn"; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mail-empty" data-tone={tone}>
      {icon ? (
        <span className="mail-empty-icon" aria-hidden>
          <Icon name={icon} size={20} />
        </span>
      ) : null}
      <p>{title}</p>
      <span>{children}</span>
      {action}
    </div>
  );
}

export function MailGhost() {
  return (
    <div className="mail-ghost" aria-hidden>
      {Array.from({ length: 7 }, (_, index) => (
        <span key={index} style={{ "--row-index": index } as CSSProperties}>
          <i />
          <b />
        </span>
      ))}
    </div>
  );
}

/** Acting on many at once: what's ticked, and the tools for all of them. */
export function BulkBar({
  count,
  canArchive,
  onAction,
  onClear,
}: {
  count: number;
  canArchive: boolean;
  onAction: (action: "archive" | "delete" | "read" | "unread" | "star") => void;
  onClear: () => void;
}) {
  return (
    <div className="mail-bulk" role="toolbar" aria-label={`${count} selected`}>
      <button type="button" className="mail-bulk-clear" aria-label="Clear selection" onClick={onClear}>
        <Icon name="close" size={14} />
      </button>
      <b>{count} selected</b>
      <span className="mail-bulk-tools">
        {canArchive ? <Quick icon="archive" label="Archive" onClick={() => onAction("archive")} /> : null}
        <Quick icon="trash" label="Delete" onClick={() => onAction("delete")} />
        <Quick icon="star" label="Star" onClick={() => onAction("star")} />
        <Quick icon="mail" label="Mark read" onClick={() => onAction("read")} />
      </span>
    </div>
  );
}

export function NewDraftButton({ onWrite }: { onWrite: () => void }) {
  return (
    <Button variant="secondary" onClick={onWrite}>
      <Icon name="edit" size={16} />
      Write an email
    </Button>
  );
}

export type EnvelopeId = Id<"emailEnvelopes">;
