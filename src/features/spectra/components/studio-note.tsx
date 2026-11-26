"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@/components/icons/glyph-icons";
import { closeNotice, useClosedNotice, type NoticeKeep } from "@/components/ui/closed-notices";

/*
 * What an editor has to tell you, always as one small note floating over the
 * work, and always closable. Closing hides the words only: the caller keeps
 * the state behind them, and what can be done about it stays in the status.
 */

const SlotContext = createContext<HTMLElement | null | undefined>(undefined);

/** Where a studio's notes float. Notes raised anywhere inside it land in its slot. */
export function StudioNoteSlot({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return <SlotContext.Provider value={slot}>{children}</SlotContext.Provider>;
}

export function StudioNote({
  artifactId,
  identity,
  children,
  actions,
  tone = "plain",
  keep,
  wide = false,
  role = "status",
}: {
  artifactId: string;
  /** What it says now: a new identity is a new note, even after the last was closed. */
  identity: unknown;
  children: ReactNode;
  /** Buttons or links; the note styles them. */
  actions?: ReactNode;
  tone?: "plain" | "warning" | "danger";
  /** Remembered as closed for this visit, or on this device. Otherwise until it goes away. */
  keep?: NoticeKeep;
  wide?: boolean;
  role?: "alert" | "status" | "note";
}) {
  const slot = useContext(SlotContext);
  const [closed, setClosed] = useState<{ artifactId: string; identity: unknown } | null>(null);
  const id = `${artifactId}:${String(identity)}`;
  const remembered = useClosedNotice(id, keep ?? "visit");
  if (closed?.artifactId === artifactId && closed.identity === identity) return null;
  if (keep && remembered.closed) return null;
  if (slot === null) return null;

  const note = (
    <div role={role} className="studio-note" data-tone={tone} data-wide={wide || undefined}>
      {tone === "plain" ? null : <span className="studio-note-dot" aria-hidden />}
      <div className="studio-note-words">{children}</div>
      {actions ? <div className="studio-note-actions">{actions}</div> : null}
      <button
        type="button"
        className="studio-note-close"
        aria-label="Close this note"
        onClick={() => {
          setClosed({ artifactId, identity });
          if (keep) closeNotice(id, keep);
        }}
      >
        <X aria-hidden />
      </button>
    </div>
  );
  return slot ? createPortal(note, slot) : note;
}

/** Both versions of what clashed, whole enough to choose between. */
export function VersionPreviews({
  previews,
  application,
}: {
  previews: ReadonlyArray<{ regionId: string; spectra?: string | null; external?: string | null }>;
  application: string;
}) {
  return (
    <div className="version-previews">
      {previews.slice(0, 3).map((preview) => (
        <dl key={preview.regionId}>
          <div>
            <dt>Spectra</dt>
            <dd>{preview.spectra || "Empty"}</dd>
          </div>
          <div>
            <dt>{application}</dt>
            <dd>{preview.external || "Empty"}</dd>
          </div>
        </dl>
      ))}
      {previews.length > 3 ? <p>And {previews.length - 3} more.</p> : null}
    </div>
  );
}
