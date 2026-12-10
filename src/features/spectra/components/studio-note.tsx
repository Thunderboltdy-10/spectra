"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "@/components/icons/glyph-icons";
import { closeNotice, useClosedNotice, type NoticeKeep } from "@/components/ui/closed-notices";
import { IssueEntry, IssueMark, type IssueTone } from "@/components/ui/issue-mark";
import { foldUnchanged, wordDiff, type WordDiffSegment } from "../collaboration/word-diff";

/*
 * What an editor has to tell you. A note floats over the work for a moment
 * when it first happens, then settles into a small mark beside the work's
 * title: resting on the mark shows it again, with what can be done about it.
 * The note stays there while what it is about lasts. Hiding it only hides
 * the words; the caller keeps the state behind them.
 */

/** How long a new note floats before it settles beside the title. */
const FLOAT_MS = 6_000;

type TrayEntry = { id: string; tone: "plain" | "warning" | "danger"; current: { words: ReactNode; actions?: ReactNode; hide: () => void } };

/** The notes settled beside one work's title. */
class NoteTray {
  private entries = new Map<string, TrayEntry>();
  private listeners = new Set<() => void>();
  private version = 0;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.version;
  list = () => [...this.entries.values()];
  put(entry: TrayEntry) {
    const known = this.entries.get(entry.id);
    this.entries.set(entry.id, entry);
    if (!known || known.tone !== entry.tone) this.bump();
  }
  drop(id: string) {
    if (this.entries.delete(id)) this.bump();
  }
  private bump() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

/** Notes already seen float no more this visit, even when their editor opens again. */
const settled = new Set<string>();

const SlotContext = createContext<HTMLElement | null | undefined>(undefined);
const TrayContext = createContext<NoteTray | null>(null);

/** Where a studio's notes float and settle. Notes raised anywhere inside it land here. */
export function StudioNoteSlot({ slot, children }: { slot: HTMLElement | null | undefined; children: ReactNode }) {
  const [tray] = useState(() => new NoteTray());
  return (
    <SlotContext.Provider value={slot}>
      <TrayContext.Provider value={tray}>{children}</TrayContext.Provider>
    </SlotContext.Provider>
  );
}

/** The mark beside a work's title that holds its settled notes. */
export function StudioNoteTray() {
  const tray = useContext(TrayContext);
  useSyncExternalStore(tray?.subscribe ?? noSubscribe, tray?.snapshot ?? zero, zero);
  const entries = tray?.list() ?? [];
  if (!entries.length) return null;
  const tone: IssueTone = entries.some((entry) => entry.tone === "danger")
    ? "danger"
    : entries.some((entry) => entry.tone === "warning")
      ? "warning"
      : "info";
  return (
    <IssueMark tone={tone} label={entries.length === 1 ? "A note about this work" : `${entries.length} notes about this work`} className="studio-note-tray">
      {entries.map((entry) => (
        <IssueEntry
          key={entry.id}
          tone={entry.tone === "plain" ? "info" : entry.tone}
          actions={entry.current.actions ? <span className="studio-note-actions">{entry.current.actions}</span> : undefined}
          onHide={entry.current.hide}
        >
          {entry.current.words}
        </IssueEntry>
      ))}
    </IssueMark>
  );
}

const noSubscribe = () => () => {};
const zero = () => 0;

export function StudioNote({
  artifactId,
  identity,
  children,
  actions,
  tone = "plain",
  keep,
  wide = false,
  role = "status",
  quiet = false,
  everyOpen = false,
}: {
  artifactId: string;
  /** What it says now: a new identity is a new note, even after the last was closed. */
  identity: unknown;
  children: ReactNode;
  /** Buttons or links; the note styles them. */
  actions?: ReactNode;
  tone?: "plain" | "warning" | "danger";
  /** Remembered as hidden for this visit, or on this device. Otherwise until it goes away. */
  keep?: NoticeKeep;
  wide?: boolean;
  role?: "alert" | "status" | "note";
  /** Goes straight to the mark beside the title instead of floating over the work first. */
  quiet?: boolean;
  /** Floats over the work again each time it is opened, closed or not before. */
  everyOpen?: boolean;
}) {
  const slot = useContext(SlotContext);
  const tray = useContext(TrayContext);
  const [closed, setClosed] = useState<{ artifactId: string; identity: unknown } | null>(null);
  const id = `${artifactId}:${String(identity)}`;
  const remembered = useClosedNotice(id, keep ?? "visit");
  const [settledHere, setSettledHere] = useState(() => !everyOpen && settled.has(id));
  // Opened again, it is news again.
  useEffect(() => (everyOpen ? () => void settled.delete(id) : undefined), [everyOpen, id]);
  const hovered = useRef(false);
  const isClosed = (closed?.artifactId === artifactId && closed.identity === identity) || Boolean(keep && remembered.closed);
  const hide = () => {
    setClosed({ artifactId, identity });
    if (keep) closeNotice(id, keep);
  };
  const settle = () => {
    settled.add(id);
    setSettledHere(true);
  };
  const resting = Boolean(tray) && (quiet || settledHere || (!everyOpen && settled.has(id)) || slot === null);

  // A new note floats for a moment, longer while the pointer is on it.
  useEffect(() => {
    if (!tray || resting || isClosed) return;
    let timer = window.setTimeout(function tick() {
      if (hovered.current) timer = window.setTimeout(tick, 1_500);
      else settle();
    }, FLOAT_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tray, id, resting, isClosed]);

  // Settled, it lives in the tray with whatever it says now.
  const current = useRef({ words: children, actions, hide });
  current.current = { words: children, actions, hide };
  useLayoutEffect(() => {
    if (!tray || !resting || isClosed) return;
    tray.put({ id, tone, current: current.current });
  });
  useEffect(() => {
    if (!tray || !resting || isClosed) return;
    return () => tray.drop(id);
  }, [tray, id, resting, isClosed]);

  if (isClosed || resting) return null;
  if (slot === null) return null;

  const note = (
    <div
      role={role}
      className="studio-note"
      data-tone={tone}
      data-wide={wide || undefined}
      onPointerEnter={() => (hovered.current = true)}
      onPointerLeave={() => (hovered.current = false)}
    >
      {tone === "plain" ? null : <span className="studio-note-dot" aria-hidden />}
      <div className="studio-note-words">{children}</div>
      {actions ? <div className="studio-note-actions">{actions}</div> : null}
      <button
        type="button"
        className="studio-note-close"
        aria-label={tray ? "Put this note beside the title" : "Close this note"}
        onClick={() => (tray ? settle() : hide())}
      >
        <X aria-hidden />
      </button>
    </div>
  );
  return slot ? createPortal(note, slot) : note;
}

export type VersionPart = "spectra" | "word" | "both";

function DiffText({ segments, shown }: { segments: readonly WordDiffSegment[]; shown: "added" | "removed" }) {
  const parts = segments.filter((segment) => segment.kind === "same" || segment.kind === shown);
  if (!parts.some((segment) => segment.text.trim())) return <em>Empty</em>;
  return parts.map((segment, index) => (segment.kind === "same" ? <span key={index}>{segment.text}</span> : <mark key={index}>{segment.text}</mark>));
}

/**
 * Both versions of each part that clashed, one above the other, with the
 * words they don't share tinted. With `onChoose` every part gets its own
 * choice and a pip in the row at the top; without it the parts are shown and
 * the whole-document buttons decide.
 */
export function VersionPreviews({
  previews,
  application,
  chosen,
  onChoose,
}: {
  previews: ReadonlyArray<{ regionId: string; spectra?: string | null; external?: string | null }>;
  application: string;
  chosen?: Readonly<Record<string, VersionPart>>;
  onChoose?: (regionId: string, part: VersionPart) => void;
}) {
  const shown = onChoose ? previews : previews.slice(0, 3);
  const done = previews.filter((preview) => chosen?.[preview.regionId]).length;
  return (
    <div className="version-previews">
      {onChoose && previews.length > 1 ? (
        <ol className="version-pips" aria-label={`${done} of ${previews.length} chosen`}>
          {previews.map((preview) => (
            <li key={preview.regionId} data-chosen={chosen?.[preview.regionId]} />
          ))}
        </ol>
      ) : null}
      {shown.map((preview) => {
        const segments = foldUnchanged(wordDiff(preview.external ?? "", preview.spectra ?? ""));
        const choice = chosen?.[preview.regionId];
        return (
          <section key={preview.regionId} className="version-pair" data-chosen={choice}>
            <div className="version-side" data-side="spectra">
              <span className="version-side-name">Spectra</span>
              <p><DiffText segments={segments} shown="added" /></p>
            </div>
            <div className="version-side" data-side="word">
              <span className="version-side-name">{application}</span>
              <p><DiffText segments={segments} shown="removed" /></p>
            </div>
            {onChoose ? (
              <div className="version-pair-choices" role="radiogroup" aria-label="Which to keep">
                {(["spectra", "word", "both"] as const).map((part) => (
                  <button
                    key={part}
                    type="button"
                    role="radio"
                    aria-checked={choice === part}
                    data-part={part}
                    onClick={() => onChoose(preview.regionId, part)}
                  >
                    {part === "both" ? "Keep both" : part === "spectra" ? "Use Spectra's" : `Use ${application}'s`}
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}
      {shown.length < previews.length ? <p>And {previews.length - shown.length} more.</p> : null}
    </div>
  );
}
