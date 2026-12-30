"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowMenu, type OverflowItem } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { toast } from "@/components/ui/toast";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { MailboxWire } from "../../../../../convex/mail";
import { calendarPost } from "../../calendar/data/calendar-post";
import { spectraBus } from "../../events";
import { openOutsideFile, shownType } from "../../files/open-outside-file";
import { handOffToLibrary } from "../../workbench/library-handoff";
import { cleanEmail, emailDocument, fitEmailToTheme, themeLook, type EmailLook } from "../clean-email";
import { findWhen } from "../find-when";
import { boxInk } from "../ink";
import { attachmentFile, conversation, readMessage, setRead, type MailAttachment, type MailFolder, type MailMessage, type MailSummary, type MoveTarget, type WellKnown } from "../reading";
import { recipientLabel, type Recipient } from "../recipients";
import { fullTime, listTime, sendLabel } from "../when-words";
import { downloadDocumentBlob } from "../../components/artifact-studio-file-utils";
import { Avatar } from "./mail-list";
import { ProviderMark, boxName } from "./provider-mark";

/*
 * One email, read (docs/workspace/05-mail.md, "The page"), the same for
 * Outlook and Gmail: its tools on top, as Outlook keeps them; the subject
 * with where it lives; who sent it and to whom, with every address one click
 * away; the earlier emails of the conversation, folded; then the email
 * itself, in the theme's own ink, and what it carries. Pictures load as
 * the email shows them (only Junk keeps them back); a link that says one
 * address and goes to another is marked.
 */

export type ReadyReply = { id: Id<"mailReplies">; messageId: string; text: string; missing?: string };
export type ReaderAction = "reply" | "replyAll" | "forward" | "archive" | "delete" | "unread" | "star" | "junk" | "restore";

export const sizeWords = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** The file's kind, as a glyph and a word. */
function fileKind(file: MailAttachment): { icon: IconName; word: string } {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (type.startsWith("image/")) return { icon: "image", word: "Picture" };
  if (type === "application/pdf" || name.endsWith(".pdf")) return { icon: "pdf", word: "PDF" };
  if (/\.(docx?|odt|rtf)$/.test(name)) return { icon: "word", word: "Word" };
  if (/\.(xlsx?|ods|csv)$/.test(name)) return { icon: "excel", word: "Excel" };
  if (/\.(pptx?|odp|key)$/.test(name)) return { icon: "powerpoint", word: "PowerPoint" };
  if (/\.(ics)$/.test(name) || type === "text/calendar") return { icon: "calendar", word: "Invitation" };
  if (/\.(zip|rar|7z|gz)$/.test(name)) return { icon: "storage", word: "Archive" };
  return { icon: "attach", word: name.includes(".") ? name.split(".").pop()!.toUpperCase().slice(0, 6) : "File" };
}

/** Files Spectra can open as artifacts of its own. */
const OPENS_IN_SPECTRA = /\.(docx?|xlsx?|pptx?|pdf|csv|md|txt|odt|ods|odp|rtf|png|jpe?g|gif|webp|svg)$/i;

export function MailReader({
  summary,
  box,
  where,
  folders,
  onAction,
  onMove,
  onRead,
  ready,
  onUseReply,
  onDropReply,
}: {
  summary: MailSummary;
  box: MailboxWire | undefined;
  /** The well-known folder it was opened from, when it was. */
  where: WellKnown | null;
  /** The account's own folders, for Move to. */
  folders: MailFolder[];
  onAction: (action: ReaderAction, message: MailMessage) => void;
  onMove: (message: MailMessage, to: MoveTarget, name: string) => void;
  onRead: (id: string) => void;
  /** An answer Spectra wrote while they were away. */
  ready?: ReadyReply;
  onUseReply: (reply: ReadyReply, message: MailMessage) => void;
  onDropReply: (reply: ReadyReply) => void;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<MailMessage | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [thread, setThread] = useState<MailSummary[]>([]);
  const [details, setDetails] = useState(false);

  useEffect(() => {
    let live = true;
    setMessage(null);
    setFailed(null);
    setThread([]);
    setDetails(false);
    readMessage(summary.connectionId, summary.id)
      .then((read) => {
        if (!live) return;
        setMessage(read);
        // Counted as read once the provider says so; one it refused stays unread.
        if (read.unread) void setRead(read.connectionId, read.id, true).then(() => onRead(read.id), () => undefined);
      })
      .catch((error: Error) => live && setFailed(error.message));
    void conversation(summary.connectionId, summary).then((list) => live && setThread(list));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary.connectionId, summary.id]);

  // Pictures show as the email meant them; only Junk keeps them back, so a spammer can't see it was opened.
  const pictures = where !== "junkemail";
  const clean = useMemo(() => (message ? cleanEmail(message.html, { showImages: pictures, inline: message.inline }) : null), [message, pictures]);
  const themed = useThemeLook();
  const look = message ? themed : undefined;

  const shown = message ?? summary;
  const plain = message ? message.html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim() : "";
  const provider = box?.provider === "google" ? "Gmail" : "Outlook";
  const inTrash = where === "deleteditems";
  const inJunk = where === "junkemail";
  const earlier = thread.filter((entry) => entry.receivedAt <= shown.receivedAt);
  const later = thread.filter((entry) => entry.receivedAt > shown.receivedAt);

  async function makeTask() {
    if (!message) return;
    const sender = message.from ? `${recipientLabel(message.from)} (${message.from.address})` : "an email";
    await calendarPost({
      action: "createPersonalItem",
      kind: "task",
      title: message.subject.slice(0, 300),
      notes: `From ${sender}${message.webLink ? `\nOpen the email: ${message.webLink}` : ""}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    toast.success("Added to your tasks", { action: { label: "Show", onClick: () => router.push("/calendar/tasks") } });
  }

  async function addToCalendar() {
    if (!message) return;
    // "Tomorrow" in an email means the day after it was sent, not after it was opened.
    const found = findWhen(`${message.subject}. ${plain.slice(0, 4000)}`, message.receivedAt || Date.now());
    if (!found) {
      toast("No date in this email", { action: { label: "Open Calendar", onClick: () => router.push("/calendar") } });
      return;
    }
    await calendarPost({
      action: "createPersonalItem",
      kind: "personal_event",
      title: message.subject.slice(0, 300),
      notes: message.webLink ? `Open the email: ${message.webLink}` : undefined,
      startAt: found.at,
      endAt: found.allDay ? found.at : found.end ?? found.at + 3_600_000,
      allDay: found.allDay,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    toast.success(found.allDay ? `Added for ${sendLabel(found.at).replace(/ at .*$/, "")}` : `Added for ${sendLabel(found.at)}`, {
      description: `Read from “${found.words}”`,
      action: { label: "Show", onClick: () => router.push(`/calendar?at=${found.at}`) },
    });
  }

  function askSpectra() {
    if (!message) return;
    const sender = message.from ? recipientLabel(message.from) : "someone";
    spectraBus.emit("island.compose", {
      fresh: true,
      text: `About this email from ${sender}, “${message.subject}”:\n\n${plain.slice(0, 6000)}\n\n`,
    });
  }

  function print() {
    if (!message || !clean) return;
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
    const people = (list: Recipient[]) => list.map((entry) => `${recipientLabel(entry)} &lt;${entry.address}&gt;`).join(", ");
    const head = `<h2 style="font:600 18px/1.3 sans-serif;margin:0 0 6px">${escapeText(message.subject)}</h2><p style="font:12px/1.5 sans-serif;color:#555;margin:0 0 16px">From ${message.from ? people([message.from]) : "unknown"}<br>To ${people(message.to)}${message.cc.length ? `<br>Copy ${people(message.cc)}` : ""}<br>${escapeText(fullTime(message.receivedAt))}</p><hr>`;
    frame.srcdoc = emailDocument(head + clean.html, pictures);
    frame.onload = () => {
      frame.contentWindow?.print();
      window.setTimeout(() => frame.remove(), 60_000);
    };
    document.body.appendChild(frame);
  }

  const moveItems: OverflowItem[] = [
    ...(where !== "inbox" ? [{ key: "move:inbox", label: "Inbox", icon: "inbox" as const }] : []),
    ...(where !== "archive" && !inTrash ? [{ key: "move:archive", label: box?.provider === "google" ? "All mail (archive)" : "Archive", icon: "archive" as const }] : []),
    ...folders.map((entry, index) => ({ key: `folder:${entry.id}`, label: entry.name, icon: (box?.provider === "google" ? "bookmark" : "folder") as IconName, divided: index === 0 })),
  ];

  const moreItems: OverflowItem[] = [
    { key: "unread", label: "Mark unread", icon: "mail" },
    { key: inJunk ? "notjunk" : "junk", label: inJunk ? "Not junk" : "Move to Junk", icon: "problem" },
    { key: "task", label: "Make a task", icon: "checklist", divided: true },
    { key: "calendar", label: "Add to calendar", icon: "calendar" },
    { key: "ask", label: "Ask Spectra about it", icon: "conversations" },
    { key: "print", label: "Print", icon: "document", divided: true },
    ...(message?.webLink ? [{ key: "web", label: `Open in ${provider}`, icon: "external" as const }] : []),
  ];

  return (
    <article className="mail-reader" style={{ "--box-ink": boxInk(box?.colour) } as CSSProperties} aria-label={shown.subject}>
      <div className="mail-tools" role="toolbar" aria-label="Email">
        <span className="mail-tools-group">
          <ToolButton icon="reply" label="Reply" disabled={!message} onClick={() => message && onAction("reply", message)} />
          <ToolButton icon="people" label="Reply all" disabled={!message} onClick={() => message && onAction("replyAll", message)} />
          <ToolButton icon="arrowRight" label="Forward" disabled={!message} onClick={() => message && onAction("forward", message)} />
        </span>
        <span className="mail-tools-gap" />
        <span className="mail-tools-group">
          {inTrash || inJunk ? (
            <ToolButton icon="undo" label={inTrash ? "Restore" : "Not junk"} disabled={!message} onClick={() => message && onAction("restore", message)} />
          ) : (
            <IconButton icon="archive" label="Archive" shortcut="E" size="compact" disabled={!message || where === "archive"} onClick={() => message && onAction("archive", message)} />
          )}
          {!inTrash ? <IconButton icon="trash" label="Delete" shortcut="#" size="compact" disabled={!message} onClick={() => message && onAction("delete", message)} /> : null}
          <OverflowMenu
            label="Move to"
            icon="folder"
            size={28}
            items={moveItems}
            onSelect={(key) => {
              if (!message) return;
              if (key.startsWith("move:")) onMove(message, key.slice(5) as WellKnown, key === "move:inbox" ? "Inbox" : "Archive");
              else if (key.startsWith("folder:")) {
                const target = folders.find((entry) => entry.id === key.slice(7));
                if (target) onMove(message, { folderId: target.id }, target.name);
              }
            }}
          />
          <IconButton
            icon="star"
            label={shown.flagged ? "Unstar" : "Star"}
            shortcut="S"
            size="compact"
            pressed={shown.flagged}
            disabled={!message}
            onClick={() => {
              if (!message) return;
              setMessage({ ...message, flagged: !message.flagged });
              onAction("star", message);
            }}
          />
          <OverflowMenu
            label="More for this email"
            size={28}
            items={moreItems}
            onSelect={(key) => {
              if (!message) return;
              const failedSave = (error: unknown) => toast.error(error instanceof Error ? error.message : "That didn't save.");
              if (key === "unread") onAction("unread", message);
              else if (key === "junk") onAction("junk", message);
              else if (key === "notjunk") onAction("restore", message);
              else if (key === "task") void makeTask().catch(failedSave);
              else if (key === "calendar") void addToCalendar().catch(failedSave);
              else if (key === "ask") askSpectra();
              else if (key === "print") print();
              else if (key === "web" && message.webLink) window.open(message.webLink, "_blank", "noopener,noreferrer");
            }}
          />
        </span>
      </div>

      {failed ? (
        <div className="mail-reader-note">
          <Icon name="problem" size={22} />
          <p>{failed}</p>
        </div>
      ) : (
        <div className="mail-read">
          <header className="mail-read-head">
            <h2 className="mail-read-subject">{shown.subject || "(no subject)"}</h2>
            <div className="mail-read-tags">
              {box ? (
                <span className="mail-read-tag is-account" title={box.address}>
                  <ProviderMark provider={box.provider} size={12} />
                  {boxName(box)}
                </span>
              ) : null}
              {shown.labels?.map((label) => (
                <span key={label} className="mail-read-tag">
                  {label}
                </span>
              ))}
              {thread.length ? <span className="mail-read-tag is-quiet">{thread.length + 1} in this conversation</span> : null}
            </div>
          </header>

          {earlier.length ? <Thread entries={earlier} /> : null}

          <section className="mail-letter">
            <div className="mail-letter-head">
              <Avatar person={shown.from} size={42} />
              <div className="mail-letter-who">
                <p className="mail-letter-from">
                  <b>{shown.from ? recipientLabel(shown.from) : "Unknown sender"}</b>
                  {shown.from?.name ? <span>{shown.from.address}</span> : null}
                </p>
                <button type="button" className="mail-letter-to" aria-expanded={details} onClick={() => setDetails((value) => !value)}>
                  <span>{message ? toLine(message, box?.address) : " "}</span>
                  <Icon name="chevronDown" size={12} />
                </button>
              </div>
              <div className="mail-letter-side">
                <Tooltip label={fullTime(shown.receivedAt)}>
                  <time className="mail-letter-time" dateTime={new Date(shown.receivedAt).toISOString()}>
                    {listTime(shown.receivedAt, Date.now())}
                  </time>
                </Tooltip>
                {message?.files.length ? (
                  <span className="mail-letter-files">
                    <Icon name="attach" size={13} />
                    {message.files.length}
                  </span>
                ) : null}
              </div>
            </div>

            {details && message ? (
              <dl className="mail-details">
                <Line name="From" list={message.from ? [message.from] : []} />
                {message.replyTo.length && message.replyTo[0]!.address !== message.from?.address ? <Line name="Replies to" list={message.replyTo} /> : null}
                <Line name="To" list={message.to} />
                {message.cc.length ? <Line name="Copy" list={message.cc} /> : null}
                {message.bcc.length ? <Line name="Hidden copy" list={message.bcc} /> : null}
                <dt>Date</dt>
                <dd>{fullTime(message.receivedAt)}</dd>
                {box ? (
                  <>
                    <dt>Account</dt>
                    <dd>
                      {box.address} ({provider})
                    </dd>
                  </>
                ) : null}
              </dl>
            ) : null}

            {clean && clean.misleading > 0 ? (
              <div className="mail-guards">
                {clean.misleading > 0 ? (
                  <div className="mail-banner" data-tone="warn">
                    <Icon name="problem" size={16} />
                    <span>
                      {clean.misleading === 1 ? "A link here shows one address but goes to another." : `${clean.misleading} links here show one address but go to another.`}{" "}
                      They&apos;re marked in yellow.
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="mail-letter-body" data-paper={look?.paper || undefined}>
              {clean ? <EmailFrame html={emailDocument(clean.html, pictures, look)} title={shown.subject} look={look} /> : <div className="mail-body-ghost" aria-busy />}
              {message && !plain && !message.files.length ? <p className="mail-reader-note is-inline">This email has no words.</p> : null}
            </div>

            {message?.files.length ? <Attachments message={message} /> : null}
          </section>

          {later.length ? <Thread entries={later} /> : null}

          {ready ? (
            <section className="mail-ready" aria-label="Reply ready">
              <header>
                <Icon name="reply" size={15} />
                <b>Reply ready</b>
                <span>Written by Spectra. Nothing is sent until you send it.</span>
              </header>
              <p>{ready.text}</p>
              {ready.missing ? <span className="mail-ready-missing">To fill in: {ready.missing}</span> : null}
              <footer>
                <Button variant="primary" disabled={!message} onClick={() => message && onUseReply(ready, message)}>
                  Open reply
                </Button>
                <Button variant="ghost" onClick={() => onDropReply(ready)}>
                  Not needed
                </Button>
              </footer>
            </section>
          ) : null}

          <div className="mail-answer">
            <Button variant="secondary" disabled={!message} onClick={() => message && onAction("reply", message)}>
              <Icon name="reply" size={15} />
              Reply
            </Button>
            <Button variant="ghost" disabled={!message} onClick={() => message && onAction("replyAll", message)}>
              <Icon name="people" size={15} />
              Reply all
            </Button>
            <Button variant="ghost" disabled={!message} onClick={() => message && onAction("forward", message)}>
              <Icon name="arrowRight" size={15} />
              Forward
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}

function ToolButton({ icon, label, disabled, onClick }: { icon: IconName; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="mail-tool" disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={15} />
      <span>{label}</span>
    </button>
  );
}

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** "to you, Ana and 2 others": short, with the whole list a click away. */
function toLine(message: MailMessage, own: string | undefined) {
  const me = own?.toLowerCase();
  const named = [...message.to, ...message.cc].map((entry) => (entry.address.toLowerCase() === me ? "you" : recipientLabel(entry)));
  if (!named.length) return "to you";
  const first = [...new Set(named)];
  if (first.length <= 3) return `to ${first.join(", ")}`;
  return `to ${first.slice(0, 2).join(", ")} and ${first.length - 2} others`;
}

function Line({ name, list }: { name: string; list: Recipient[] }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>
        {list.length
          ? list.map((entry, index) => (
              <span key={`${entry.address}-${index}`} className="mail-person">
                {entry.name ? <b>{entry.name}</b> : null}
                <a href={`mailto:${entry.address}`} onClick={(event) => event.preventDefault()}>
                  {entry.address}
                </a>
              </span>
            ))
          : "No one"}
      </dd>
    </>
  );
}

/** The other emails of the conversation, folded; each opens in place. */
function Thread({ entries }: { entries: MailSummary[] }) {
  const [open, setOpen] = useState<Record<string, MailMessage | "loading" | undefined>>({});
  return (
    <ol className="mail-thread">
      {entries.map((entry) => {
        const read = open[entry.id];
        return (
          <li key={entry.id} className="mail-thread-item" data-open={read ? true : undefined}>
            <button
              type="button"
              className="mail-thread-head"
              aria-expanded={Boolean(read)}
              onClick={() => {
                if (read) {
                  setOpen((current) => ({ ...current, [entry.id]: undefined }));
                  return;
                }
                setOpen((current) => ({ ...current, [entry.id]: "loading" }));
                void readMessage(entry.connectionId, entry.id)
                  .then((message) => setOpen((current) => ({ ...current, [entry.id]: message })))
                  .catch(() => setOpen((current) => ({ ...current, [entry.id]: undefined })));
              }}
            >
              <Avatar person={entry.from} size={28} />
              <b>{entry.from ? recipientLabel(entry.from) : "Unknown sender"}</b>
              <span className="mail-thread-snippet">{read ? "" : entry.snippet}</span>
              <time>{listTime(entry.receivedAt, Date.now())}</time>
            </button>
            {read === "loading" ? <div className="mail-body-ghost is-short" aria-busy /> : read ? <ThreadBody message={read} /> : null}
          </li>
        );
      })}
    </ol>
  );
}

function ThreadBody({ message }: { message: MailMessage }) {
  const clean = useMemo(() => cleanEmail(message.html, { showImages: false, inline: message.inline }), [message]);
  const look = useThemeLook();
  return (
    <div className="mail-letter-body is-thread" data-paper={look.paper || undefined}>
      <EmailFrame html={emailDocument(clean.html, false, look)} title={message.subject} look={look} />
    </div>
  );
}

/** What the email carries: each file as a card, pictures with a preview; open, save, or bring it into the Library. */
function Attachments({ message }: { message: MailMessage }) {
  const total = message.files.reduce((sum, file) => sum + file.size, 0);
  const [busy, setBusy] = useState<string | null>(null);

  async function fetchFile(file: MailAttachment) {
    return attachmentFile(message.connectionId, message.id, file);
  }

  async function run(file: MailAttachment, what: "open" | "save" | "library") {
    setBusy(`${what}:${file.id}`);
    try {
      const blob = await fetchFile(file);
      if (what === "save") downloadDocumentBlob(file.name, blob);
      else if (what === "library") {
        handOffToLibrary(new File([blob], file.name, { type: file.type || blob.type }));
        toast.success(`Adding ${file.name} to your Library`);
      } else if (!openOutsideFile(blob, file.type)) downloadDocumentBlob(file.name, blob);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That file didn't download.");
    } finally {
      setBusy(null);
    }
  }

  async function saveAll() {
    for (const file of message.files) await run(file, "save");
  }

  return (
    <section className="mail-files" aria-label="Attachments">
      <header className="mail-files-head">
        <b>
          {message.files.length} {message.files.length === 1 ? "file" : "files"}
        </b>
        <span>{sizeWords(total)}</span>
        {message.files.length > 1 ? (
          <button type="button" className="mail-files-all" onClick={() => void saveAll()}>
            <Icon name="download" size={14} />
            Download all
          </button>
        ) : null}
      </header>
      <ul>
        {message.files.map((file) => (
          <FileCard
            key={file.id}
            file={file}
            busy={busy?.endsWith(`:${file.id}`) ?? false}
            preview={file.type.startsWith("image/") && shownType(file.type) && file.size < 6_000_000 ? () => fetchFile(file) : null}
            onOpen={() => void run(file, "open")}
            onSave={() => void run(file, "save")}
            onLibrary={OPENS_IN_SPECTRA.test(file.name) ? () => void run(file, "library") : null}
          />
        ))}
      </ul>
    </section>
  );
}

function FileCard({
  file,
  busy,
  preview,
  onOpen,
  onSave,
  onLibrary,
}: {
  file: MailAttachment;
  busy: boolean;
  preview: (() => Promise<Blob>) | null;
  onOpen: () => void;
  onSave: () => void;
  onLibrary: (() => void) | null;
}) {
  const kind = fileKind(file);
  const [thumb, setThumb] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (!preview || started.current) return;
    started.current = true;
    let url: string | null = null;
    void preview()
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setThumb(url);
      })
      .catch(() => undefined);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [preview]);
  return (
    <li className="mail-file" data-busy={busy || undefined}>
      <button type="button" className="mail-file-open" onClick={onOpen} aria-label={`Open ${file.name}`}>
        <span className="mail-file-face" data-kind={kind.icon}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local preview made in the browser */}
          {thumb ? <img src={thumb} alt="" /> : <Icon name={kind.icon} size={22} />}
        </span>
        <span className="mail-file-words">
          <b>{file.name}</b>
          <span>
            {kind.word}, {sizeWords(file.size)}
          </span>
        </span>
      </button>
      <span className="mail-file-tools">
        {onLibrary ? <IconButton icon="library" label="Add to Library" size="compact" onClick={onLibrary} /> : null}
        <IconButton icon="download" label="Download" size="compact" onClick={onSave} />
      </span>
    </li>
  );
}

/** The email on its paper: no scripts, its own height, links open in a new tab. */
/** The theme's ink for emails, read again whenever light and dark swap, so an open email follows. */
export function useThemeLook(): EmailLook {
  const [mode, setMode] = useState<string | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setMode(`${root.getAttribute("data-spectra-dark")}:${root.getAttribute("data-spectra-contrast")}`);
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-spectra-dark", "data-spectra-contrast"] });
    return () => observer.disconnect();
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => themeLook(), [mode]);
}

export function EmailFrame({ html, title, look }: { html: string; title: string; look?: EmailLook }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    let observer: ResizeObserver | null = null;
    const fit = () => {
      const body = node.contentDocument?.body;
      if (!body) return;
      if (look && !look.paper) {
        try {
          fitEmailToTheme(node.contentDocument!, look);
        } catch {
          // An email Spectra can't walk keeps its own colours.
        }
      }
      setHeight(Math.max(60, Math.ceil(node.contentDocument!.documentElement.scrollHeight)));
      observer?.disconnect();
      observer = new ResizeObserver(() => setHeight(Math.max(60, Math.ceil(node.contentDocument?.documentElement.scrollHeight ?? 60))));
      observer.observe(body);
    };
    node.addEventListener("load", fit);
    return () => {
      node.removeEventListener("load", fit);
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);
  return (
    <iframe
      ref={frame}
      className="mail-paper"
      title={title || "Email"}
      // Same origin only so the page can size the frame; nothing in it can run.
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={html}
      style={{ height }}
    />
  );
}

