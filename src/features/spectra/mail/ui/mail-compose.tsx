"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useMutation } from "convex/react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { SelectField } from "@/components/ui/select";
import { SplitButton } from "@/components/ui/split-button";
import { toast } from "@/components/ui/toast";
import { DayField, TimeField } from "@/components/ui/when-fields";
import { todayKey } from "@/components/ui/when";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { MailboxWire } from "../../../../../convex/mail";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import { TaskLinks } from "../../components/task/task-links";
import { goConnect, sendFailure } from "../connect-mail";
import { boxName } from "./provider-mark";
import { addRecipients, readRecipients, recipientLabel, type Recipient } from "../recipients";
import { mondayMorning, sendLabel, tomorrowMorning } from "../when-words";

const ArtifactRichTextEditor = dynamic(() => import("../../components/artifact-rich-text-editor").then((module) => module.ArtifactRichTextEditor), {
  ssr: false,
  loading: () => <div className="mail-body-ghost" aria-hidden />,
});

/*
 * Writing an email (docs/workspace/05-mail.md, "The Email artifact"), laid
 * out as Outlook does: Send and the draft's tools in the bar on top; one box
 * with the From, To, Cc and Subject lines; what it carries from the Library;
 * then Spectra's editor filling the rest of the pane. A failed send says why
 * here, with the button that fixes it. It saves as the person writes;
 * closing an empty one leaves nothing behind. Several can be open at once,
 * each a tab along the bottom of Mail.
 */

type Draft = {
  connectionId?: Id<"cloudConnections">;
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  bodyHtml: string;
  attachments: { workId: Id<"spectraArtifacts">; title: string }[];
};

const SAVE_AFTER_MS = 700;

export const plainWords = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim();

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^[A-Z_]+:\s*/, "").replace(/^Uncaught Error:\s*/, "");

export function MailCompose({
  id,
  boxes,
  known,
  onClose,
  onTitle,
  onBlank,
  onSent,
}: {
  id: Id<"emailEnvelopes">;
  boxes: readonly MailboxWire[];
  /** Addresses seen in the lists, offered as the person types. */
  known: readonly Recipient[];
  onClose: () => void;
  /** Its name for the tab along the bottom: the subject, or what it is. */
  onTitle?: (id: Id<"emailEnvelopes">, title: string) => void;
  /** Whether it is still a new email nobody has touched, so "+" opens it again rather than another. */
  onBlank?: (id: Id<"emailEnvelopes">, blank: boolean) => void;
  /** After Send or Schedule; the email can be brought back with Undo. */
  onSent: (id: Id<"emailEnvelopes">, scheduled: boolean, sendAt: number) => void;
}) {
  const row = useQuery(api.mail.envelope, useAuthedArgs({ id }, "account"));
  const saveDraft = useMutation(api.mail.saveDraft);
  const sendEmail = useMutation(api.mail.send);
  const unsend = useMutation(api.mail.unsend);
  const remove = useMutation(api.mail.remove);
  const retry = useMutation(api.mail.retry);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [showCopies, setShowCopies] = useState(false);
  const [leaving, setLeaving] = useState<"sent" | "scheduled" | null>(null);
  const [confirmMany, setConfirmMany] = useState<{ count: number; sendAt?: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | null>(null);
  const pending = useRef<Draft | null>(null);
  /** The words it started with (the signature, say): only those is still blank. */
  const startWords = useRef("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(tick);
  }, []);

  // The envelope is read once; after that the page holds what is typed.
  useEffect(() => {
    if (!row || draft) return;
    startWords.current = plainWords(row.bodyHtml);
    setDraft({
      connectionId: row.connectionId,
      to: row.to,
      cc: row.cc,
      bcc: row.bcc,
      subject: row.subject,
      bodyHtml: row.bodyHtml,
      attachments: row.attachments,
    });
    if (row.cc.length || row.bcc.length) setShowCopies(true);
  }, [row, draft]);

  /** Saves what is typed; false when it didn't save, and the text waits to be saved again. */
  async function flush() {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (!next) return true;
    setSaving("saving");
    try {
      const { connectionId, ...rest } = next;
      await saveDraft({ id, ...rest, ...(connectionId ? { connectionId } : {}) });
      setSaving(pending.current ? "idle" : "saved");
      return true;
    } catch (error) {
      pending.current ??= next;
      setSaving("failed");
      toast.error(words(error));
      return false;
    }
  }

  // Whatever is still unsaved goes when the pane closes; an email left blank goes away.
  const blank = useRef(false);
  useEffect(
    () => () => {
      if (blank.current && !pending.current) void remove({ id }).catch(() => undefined);
      else if (pending.current) void flush();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function change(patch: Partial<Draft>) {
    setDraft((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      pending.current = next;
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_AFTER_MS);
      return next;
    });
  }

  const senders = useMemo(() => boxes.filter((box) => box.state !== "needs_permission"), [boxes]);
  const empty = draft
    ? !draft.to.length && !draft.cc.length && !draft.bcc.length && !draft.subject.trim() && plainWords(draft.bodyHtml) === startWords.current && !draft.attachments.length
    : true;
  useEffect(() => {
    blank.current = row?.state === "draft" && Boolean(draft) && empty;
  }, [row?.state, draft, empty]);
  const untouched = row?.state === "draft" && Boolean(draft) && empty && !row.replyTo;
  useEffect(() => {
    onBlank?.(id, untouched);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [untouched, id]);

  // The tab along the bottom shows the subject as it is typed.
  const tabTitle = draft ? draft.subject.trim() || (row?.replyTo ? `Reply to ${row.replyTo.from ?? "an email"}` : "New email") : "";
  useEffect(() => {
    if (tabTitle) onTitle?.(id, tabTitle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabTitle, id]);

  async function close() {
    if (row?.state === "draft" && empty && !pending.current) {
      await remove({ id }).catch(() => undefined);
    } else if (!(await flush())) return; // Closing would lose what didn't save.
    onClose();
  }

  async function go(sendAt?: number, confirmed = false) {
    if (!draft || busy) return;
    if (!draft.to.length && !draft.cc.length && !draft.bcc.length) {
      toast.error("Add who it goes to first.");
      return;
    }
    setBusy(true);
    try {
      // Sending what was saved before the latest edits would send the wrong email.
      if (!(await flush())) return;
      const result = await sendEmail({ id, ...(sendAt ? { sendAt } : {}), ...(confirmed ? { confirmMany: true } : {}) });
      if (result.status === "confirm") {
        setConfirmMany({ count: result.count, ...(sendAt ? { sendAt } : {}) });
        return;
      }
      const scheduled = result.status === "scheduled";
      setLeaving(scheduled ? "scheduled" : "sent");
      window.setTimeout(() => onSent(id, scheduled, result.sendAt), 420);
    } catch (error) {
      toast.error(words(error));
    } finally {
      setBusy(false);
    }
  }

  if (row === null) {
    return (
      <div className="mail-compose is-gone">
        <p>This email isn&rsquo;t here any more.</p>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    );
  }
  if (!row || !draft) return <div className="mail-compose is-loading" aria-busy />;

  const scheduled = row.state === "scheduled" || row.state === "sending";
  const waiting = row.state === "scheduled" && row.editingAt !== undefined && (row.sendAt ?? 0) <= now;
  const replying = row.replyTo;
  const failure = row.state === "failed" ? sendFailure(row.lastError) : null;
  // The account it went from, even one that lost its permission (and so can't be picked to send).
  const account = boxes.find((box) => box.connectionId === draft.connectionId) ?? null;
  const kind = replying
    ? replying.mode === "forward"
      ? `Forward “${replying.subject || "(no subject)"}”`
      : `Reply to ${replying.from ?? "their email"}`
    : row.state === "draft" && empty
      ? "New email"
      : "Draft";

  return (
    <article
      className="mail-compose"
      data-leaving={leaving ?? undefined}
      aria-label={draft.subject ? `Email: ${draft.subject}` : "New email"}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          void go();
        }
      }}
    >
      {/* Send sits at the top, where Outlook keeps it, clear of the island below. */}
      <header className="mail-bar">
        <SplitButton
          className="mail-send"
          label={
            <span className="mail-send-label" title="Ctrl Enter sends">
              <Icon name="send" size={15} />
              {scheduled ? "Send now" : "Send"}
            </span>
          }
          disabled={busy || !senders.length}
          onClick={() => void go()}
          menuLabel="Send later"
          items={[
            { key: "tomorrow", label: `Send ${sendLabel(tomorrowMorning(now), now)}` },
            { key: "monday", label: `Send ${sendLabel(mondayMorning(now), now)}` },
            { key: "pick", label: "Pick a time…" },
          ]}
          onSelect={(key) => {
            if (key === "tomorrow") void go(tomorrowMorning());
            else if (key === "monday") void go(mondayMorning());
            else window.setTimeout(() => setPicking(true), 0);
          }}
        />
        <Popover open={picking} onOpenChange={setPicking}>
          <PopoverAnchor asChild>
            <span className="mail-pick-anchor" aria-hidden />
          </PopoverAnchor>
          <PopoverContent align="start" side="bottom" className="mail-pick">
            <SchedulePicker
              onPick={(at) => {
                setPicking(false);
                void go(at);
              }}
            />
          </PopoverContent>
        </Popover>
        <span className="mail-bar-title">{kind}</span>
        <span className="mail-saved" data-state={saving} aria-live="polite">
          {saving === "saving" ? "Saving" : saving === "saved" ? "Saved" : saving === "failed" ? "Not saved" : ""}
        </span>
        <IconButton
          icon="trash"
          label={row.state === "draft" || row.state === "failed" ? "Delete draft" : "Delete"}
          size="compact"
          onClick={() =>
            void remove({ id })
              .then(() => {
                pending.current = null;
                onClose();
                toast("Draft deleted");
              })
              .catch((error) => toast.error(words(error)))
          }
        />
        <IconButton icon="close" label="Close" size="compact" onClick={() => void close()} />
      </header>

      <div className="mail-compose-body">
        {failure ? (
          <div className="mail-banner" data-tone="error" role="status">
            <Icon name="problem" size={16} />
            <span>
              <b>Couldn&apos;t send.</b> {failure.words}
            </span>
            {failure.reconnect && account ? (
              <Button variant="secondary" onClick={() => goConnect(account.provider, account.connectionId)}>
                Reconnect {account.provider === "google" ? "Gmail" : "Outlook"}
              </Button>
            ) : null}
            {failure.chooseAnother ? null : (
              <Button
                variant={failure.reconnect ? "ghost" : "secondary"}
                onClick={() =>
                  void retry({ id })
                    .then(() => onSent(id, false, Date.now()))
                    .catch((error) => toast.error(words(error)))
                }
              >
                Try again
              </Button>
            )}
          </div>
        ) : scheduled ? (
          <div className="mail-banner" data-tone={waiting ? "wait" : "info"} role="status">
            <Icon name="clock" size={16} />
            <span>
              {row.state === "sending"
                ? "Sending now."
                : waiting
                  ? "Waiting for you to finish. It goes a minute after you stop writing."
                  : `Sends ${sendLabel(row.sendAt ?? now, now)}. Changes you make go with it.`}
            </span>
            {row.state === "scheduled" ? (
              <Button variant="secondary" onClick={() => void unsend({ id }).catch((error) => toast.error(words(error)))}>
                Unschedule
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="mail-fields">
          <div className="mail-field">
            <span className="mail-field-name">From</span>
            {senders.length ? (
              <SelectField
                ariaLabel="Send from"
                size="sm"
                value={draft.connectionId ?? ""}
                onChange={(value) => change({ connectionId: value as Id<"cloudConnections"> })}
                placeholder="Choose an account"
                options={senders.map((box) => ({ value: box.connectionId, label: box.nickname === box.address ? box.address : `${box.nickname} (${box.address})` }))}
                triggerClassName="mail-from"
              />
            ) : (
              <span className="mail-field-note">Connect Outlook or Gmail to send. You can still write it now.</span>
            )}
          </div>
          <RecipientField label="To" value={draft.to} known={known} autoFocus={!draft.to.length && !replying} onChange={(to) => change({ to })}>
            {showCopies ? null : (
              <button type="button" className="mail-copies" aria-expanded={false} onClick={() => setShowCopies(true)}>
                Cc Bcc{draft.cc.length + draft.bcc.length ? ` (${draft.cc.length + draft.bcc.length})` : ""}
              </button>
            )}
          </RecipientField>
          {showCopies ? (
            <>
              <RecipientField label="Cc" value={draft.cc} known={known} onChange={(cc) => change({ cc })}>
                <button type="button" className="mail-copies" aria-expanded onClick={() => setShowCopies(false)} title="Hide Cc and Bcc">
                  <Icon name="chevronUp" size={13} />
                  Hide
                </button>
              </RecipientField>
              <RecipientField label="Bcc" value={draft.bcc} known={known} onChange={(bcc) => change({ bcc })} />
            </>
          ) : null}
          <label className="mail-field">
            <span className="mail-field-name">Subject</span>
            <input
              className="mail-subject"
              value={draft.subject}
              maxLength={500}
              placeholder="Add a subject"
              onChange={(event) => change({ subject: event.target.value })}
            />
          </label>
        </div>

        <div className="mail-attach">
          {account ? (
            <SignatureButton
              box={account}
              bodyHtml={draft.bodyHtml}
              onInsert={(signature) => change({ bodyHtml: `${draft.bodyHtml}<p></p><p>${escapeHtml(signature).replace(/\n/g, "<br>")}</p>` })}
            />
          ) : null}
          <TaskLinks
            bare
            canEdit
            addLabel="Attach from Library"
            pickFirst={false}
            ids={draft.attachments.map((entry) => entry.workId)}
            onChange={(ids) =>
              change({
                attachments: ids.map((workId) => draft.attachments.find((entry) => entry.workId === workId) ?? { workId: workId as Id<"spectraArtifacts">, title: "" }),
              })
            }
          />
        </div>

        <div className="mail-body">
          <ArtifactRichTextEditor
            value={draft.bodyHtml}
            format="html"
            variant="planner"
            label="Email"
            placeholder="Write your email"
            autoFocus={Boolean(replying)}
            onChange={(bodyHtml) => change({ bodyHtml })}
          />
          {replying?.from || row.quoteHtml ? (
            <p className="mail-quote-note">
              <Icon name="reply" size={13} />
              {replying?.mode === "forward" ? "The forwarded email goes underneath." : `${replying?.from ?? "Their"} email goes underneath.`}
            </p>
          ) : null}
        </div>
      </div>

      {leaving ? (
        <span className="mail-flight" aria-hidden>
          <Icon name={leaving === "scheduled" ? "clock" : "send"} size={22} />
        </span>
      ) : null}

      <ConfirmDialog
        open={confirmMany !== null}
        title={`Send to ${confirmMany?.count ?? 0} people?`}
        detail="Everyone on To, Cc and Bcc gets this email."
        confirmLabel={`Send to ${confirmMany?.count ?? 0}`}
        onCancel={() => setConfirmMany(null)}
        onConfirm={() => {
          const at = confirmMany?.sendAt;
          setConfirmMany(null);
          void go(at, true);
        }}
      />
    </article>
  );
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The signature, from the email itself: adds the account's signature where it
 * is missing, or, for an account without one, writes it here once (saved to
 * the account, so new emails from it start with it).
 */
function SignatureButton({ box, bodyHtml, onInsert }: { box: MailboxWire; bodyHtml: string; onInsert: (signature: string) => void }) {
  const setMailbox = useMutation(api.mail.setMailbox);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const signature = box.signature.trim();
  const flat = (words: string) => words.replace(/\s+/g, " ").trim();
  if (signature && flat(plainWords(bodyHtml)).includes(flat(signature))) return null;
  if (signature)
    return (
      <button type="button" className="mail-sign" onClick={() => onInsert(signature)}>
        <Icon name="edit" size={13} />
        Add signature
      </button>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="mail-sign">
          <Icon name="edit" size={13} />
          Add signature
        </button>
      </PopoverTrigger>
      <PopoverContent sheet align="end" side="bottom" className="mail-sign-pop">
        <Textarea autoFocus rows={4} value={text} maxLength={2000} placeholder="Your name, class or role" onChange={(event) => setText(event.target.value)} />
        <p>Saved for {boxName(box)}: new emails from it start with it.</p>
        <Button
          size="sm"
          disabled={!text.trim() || saving}
          onClick={() => {
            setSaving(true);
            void setMailbox({ mailboxId: box.id, signature: text.trim() })
              .then(() => {
                onInsert(text.trim());
                setOpen(false);
              })
              .catch((error) => toast.error(words(error)))
              .finally(() => setSaving(false));
          }}
        >
          Save and add
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function SchedulePicker({ onPick }: { onPick: (at: number) => void }) {
  const [day, setDay] = useState(() => todayKey(Date.now() + 86_400_000));
  const [time, setTime] = useState("08:00");
  const at = day && time ? new Date(`${day}T${time}:00`).getTime() : NaN;
  const late = Number.isFinite(at) && at <= Date.now() + 60_000;
  return (
    <div className="mail-pick-body">
      <p className="mail-pick-title">Send it on</p>
      <DayField value={day} onChange={setDay} min={todayKey()} label="Day to send" />
      <TimeField value={time} onChange={setTime} label="Time to send" stepMinutes={15} />
      <Button variant="primary" disabled={!Number.isFinite(at) || late} onClick={() => onPick(at)}>
        <Icon name="clock" size={16} />
        {late ? "Pick a later time" : `Schedule for ${sendLabel(at)}`}
      </Button>
    </div>
  );
}

/** Addresses as chips: typed, pasted, or picked from people seen in the lists. */
function RecipientField({
  label,
  value,
  known,
  autoFocus,
  onChange,
  children,
}: {
  label: string;
  value: Recipient[];
  known: readonly Recipient[];
  autoFocus?: boolean;
  onChange: (next: Recipient[]) => void;
  children?: React.ReactNode;
}) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const term = text.trim().toLowerCase();
  const matches = term
    ? known
        .filter((entry) => !value.some((chosen) => chosen.address.toLowerCase() === entry.address.toLowerCase()))
        .filter((entry) => entry.address.toLowerCase().includes(term) || entry.name?.toLowerCase().includes(term))
        .slice(0, 5)
    : [];

  function commit(raw = text) {
    const { found, rest } = readRecipients(raw);
    if (found.length) onChange(addRecipients(value, found));
    setText(rest.join(", "));
    setBad(rest.length ? rest[0] : null);
    setCursor(0);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setCursor((current) => (current + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
      return;
    }
    if (event.key === "Enter" || event.key === "," || event.key === ";" || (event.key === "Tab" && text.trim())) {
      if (!text.trim()) return;
      event.preventDefault();
      if (matches[cursor] && !readRecipients(text).found.length) {
        onChange(addRecipients(value, [matches[cursor]]));
        setText("");
        setCursor(0);
      } else commit();
      return;
    }
    if (event.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
  }

  return (
    <div className="mail-field mail-recipients" onClick={() => input.current?.focus()}>
      <span className="mail-field-name">{label}</span>
      <ul className="mail-chips">
        {value.map((entry) => (
          <li key={entry.address} className="mail-chip" title={entry.address}>
            <span>{recipientLabel(entry)}</span>
            <button type="button" aria-label={`Remove ${recipientLabel(entry)}`} onClick={() => onChange(value.filter((other) => other !== entry))}>
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
        <li className="mail-chip-input">
          <input
            ref={input}
            value={text}
            autoFocus={autoFocus}
            aria-label={label}
            aria-invalid={bad ? true : undefined}
            data-bad={bad ? true : undefined}
            placeholder={value.length ? "" : "Name or email"}
            onChange={(event) => {
              setBad(null);
              setCursor(0);
              const next = event.target.value;
              if (/[,;\n]/.test(next) && readRecipients(next).found.length) commit(next);
              else setText(next);
            }}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text");
              if (readRecipients(pasted).found.length > 1) {
                event.preventDefault();
                commit(`${text}${pasted}`);
              }
            }}
            onBlur={() => text.trim() && commit()}
            onKeyDown={onKeyDown}
          />
          {matches.length ? (
            <ul className="mail-suggest" role="listbox" aria-label={`People for ${label}`}>
              {matches.map((entry, index) => (
                <li key={entry.address} role="option" aria-selected={index === cursor}>
                  <button
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                      onChange(addRecipients(value, [entry]));
                      setText("");
                    }}
                  >
                    <b>{entry.name ?? entry.address}</b>
                    {entry.name ? <span>{entry.address}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      </ul>
      {bad ? <span className="mail-field-bad">“{bad}” isn&apos;t an email address</span> : null}
      {children}
    </div>
  );
}
