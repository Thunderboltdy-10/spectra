"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import type { MailboxWire } from "../../../../../convex/mail";
import { requestSpectra } from "../../data/request";
import { spectraBus } from "../../events";
import { cleanEmail, emailDocument } from "../clean-email";
import { findWhen } from "../find-when";
import { boxInk } from "../ink";
import { attachmentFile, readMessage, setRead, type MailMessage, type MailSummary } from "../outlook";
import { recipientLabel, type Recipient } from "../recipients";
import { fullTime, sendLabel } from "../when-words";
import { downloadDocumentBlob } from "../../components/artifact-studio-file-utils";

/*
 * One email, read (docs/workspace/05-mail.md, "The page"): fetched straight
 * from Outlook, cleaned, and shown on white paper in a frame that runs no
 * script. Remote pictures wait for "Show pictures"; a link that says one
 * address and goes to another is marked.
 */

export type ReaderAction = "reply" | "replyAll" | "forward" | "archive" | "delete" | "unread";

const ALWAYS_KEY = "spectra.mail.pictures";

function alwaysShown(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(ALWAYS_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function rememberSender(address: string) {
  try {
    const next = [...alwaysShown(), address.toLowerCase()].slice(-400);
    window.localStorage.setItem(ALWAYS_KEY, JSON.stringify(next));
  } catch {
    // Remembered for this email only.
  }
}

const sizeWords = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export const initialOf = (entry: Recipient | null) => (entry?.name ?? entry?.address ?? "?").replace(/^[^a-z0-9]+/i, "").charAt(0).toUpperCase() || "?";

export function MailReader({
  summary,
  box,
  onAction,
  onRead,
}: {
  summary: MailSummary;
  box: MailboxWire | undefined;
  onAction: (action: ReaderAction, message: MailMessage) => void;
  onRead: (id: string) => void;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<MailMessage | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [pictures, setPictures] = useState(false);

  useEffect(() => {
    let live = true;
    setMessage(null);
    setFailed(null);
    setPictures(Boolean(summary.from && alwaysShown().has(summary.from.address.toLowerCase())));
    readMessage(summary.connectionId, summary.id)
      .then((read) => {
        if (!live) return;
        setMessage(read);
        if (read.unread) {
          onRead(read.id);
          void setRead(read.connectionId, read.id, true).catch(() => undefined);
        }
      })
      .catch((error: Error) => live && setFailed(error.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary.connectionId, summary.id]);

  const clean = useMemo(() => (message ? cleanEmail(message.html, { showImages: pictures, inline: message.inline }) : null), [message, pictures]);

  if (failed) {
    return (
      <div className="mail-reader-note">
        <Icon name="problem" size={22} />
        <p>{failed}</p>
      </div>
    );
  }

  const shown = message ?? summary;
  const plain = message ? message.html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim() : "";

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
    const found = findWhen(`${message.subject}. ${plain.slice(0, 4000)}`, Date.now());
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
      endAt: found.allDay ? found.at : found.at + 3_600_000,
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

  async function save(file: MailMessage["files"][number]) {
    if (!message) return;
    try {
      const blob = await attachmentFile(message.connectionId, message.id, file.id);
      downloadDocumentBlob(file.name, blob);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That file didn't download.");
    }
  }

  return (
    <article className="mail-reader" style={{ "--box-ink": boxInk(box?.colour) } as CSSProperties} aria-label={shown.subject}>
      <header className="mail-reader-head">
        <h2 className="mail-reader-subject">{shown.subject}</h2>
        <div className="mail-reader-from">
          <span className="mail-avatar" aria-hidden>
            {initialOf(shown.from)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="mail-reader-sender">
              <b>{shown.from ? recipientLabel(shown.from) : "Unknown sender"}</b>
              {shown.from?.name ? <span>{shown.from.address}</span> : null}
            </p>
            {message ? (
              <p className="mail-reader-to">
                To {message.to.map(recipientLabel).join(", ") || "you"}
                {message.cc.length ? `, copy to ${message.cc.map(recipientLabel).join(", ")}` : ""}
              </p>
            ) : null}
          </div>
          <time className="mail-reader-time">{fullTime(shown.receivedAt)}</time>
        </div>
        <div className="mail-reader-actions" role="toolbar" aria-label="Email">
          <Button variant="secondary" disabled={!message} onClick={() => message && onAction("reply", message)}>
            <Icon name="reply" size={16} />
            Reply
          </Button>
          <Button variant="ghost" disabled={!message} onClick={() => message && onAction("replyAll", message)}>
            Reply all
          </Button>
          <Button variant="ghost" disabled={!message} onClick={() => message && onAction("forward", message)}>
            <Icon name="arrowRight" size={16} />
            Forward
          </Button>
          <span className="mail-reader-gap" />
          <IconButton icon="archive" label="Archive" disabled={!message} onClick={() => message && onAction("archive", message)} />
          <IconButton icon="trash" label="Delete" disabled={!message} onClick={() => message && onAction("delete", message)} />
          <IconButton icon="mail" label="Mark unread" disabled={!message} onClick={() => message && onAction("unread", message)} />
          <OverflowMenu
            label="More for this email"
            items={[
              { key: "task", label: "Make a task", icon: "checklist" },
              { key: "calendar", label: "Add to calendar", icon: "calendar" },
              { key: "ask", label: "Ask Spectra", icon: "conversations" },
              ...(message?.webLink ? [{ key: "outlook", label: "Open in Outlook", icon: "external" as const, divided: true }] : []),
            ]}
            onSelect={(key) => {
              if (key === "task") void makeTask().catch((error) => toast.error(error instanceof Error ? error.message : "That didn't save."));
              else if (key === "calendar") void addToCalendar().catch((error) => toast.error(error instanceof Error ? error.message : "That didn't save."));
              else if (key === "ask") askSpectra();
              else if (key === "outlook" && message?.webLink) window.open(message.webLink, "_blank", "noopener,noreferrer");
            }}
          />
        </div>
      </header>

      {clean && (clean.blocked > 0 || clean.misleading > 0) ? (
        <div className="mail-guards">
          {clean.blocked > 0 && !pictures ? (
            <div className="mail-banner" data-tone="info">
              <Icon name="image" size={16} />
              <span>Pictures are hidden so the sender can&apos;t see you opened it.</span>
              <Button variant="secondary" onClick={() => setPictures(true)}>
                Show pictures
              </Button>
              {message?.from ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    rememberSender(message.from!.address);
                    setPictures(true);
                  }}
                >
                  Always from this sender
                </Button>
              ) : null}
            </div>
          ) : null}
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

      <div className="mail-paper-wrap">
        {clean ? <EmailFrame html={emailDocument(clean.html, pictures)} title={shown.subject} /> : <div className="mail-paper is-loading" aria-busy />}
      </div>

      {message?.files.length ? (
        <ul className="mail-files" aria-label="Attachments">
          {message.files.map((file) => (
            <li key={file.id}>
              <button type="button" className="mail-file" onClick={() => void save(file)}>
                <Icon name="attach" size={15} />
                <span className="mail-file-name">{file.name}</span>
                <span className="mail-file-size">{sizeWords(file.size)}</span>
                <Icon name="download" size={15} className="mail-file-get" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

/** The email on its paper: no scripts, its own height, links open in a new tab. */
export function EmailFrame({ html, title }: { html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    let observer: ResizeObserver | null = null;
    const fit = () => {
      const body = node.contentDocument?.body;
      if (!body) return;
      setHeight(Math.max(160, Math.ceil(node.contentDocument!.documentElement.scrollHeight)));
      observer?.disconnect();
      observer = new ResizeObserver(() => setHeight(Math.max(160, Math.ceil(node.contentDocument?.documentElement.scrollHeight ?? 160))));
      observer.observe(body);
    };
    node.addEventListener("load", fit);
    return () => {
      node.removeEventListener("load", fit);
      observer?.disconnect();
    };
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

async function calendarPost(body: Record<string, unknown>) {
  const response = await requestSpectra("/api/spectra/calendar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(payload?.error?.message ?? "That didn't save. Try again.").replace(/^[A-Z_]+:\s*/, ""));
  return payload.data as Record<string, unknown> | undefined;
}
