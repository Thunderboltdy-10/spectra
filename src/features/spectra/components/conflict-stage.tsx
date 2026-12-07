"use client";

import { memo, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { ArrowLeft, Loader2, X } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { IslandMark } from "@/components/ui/island-marks";
import type { TextSpan } from "../collaboration/word-diff";
import { compareConflictRuns, equationHtml, splitByChanges, type ConflictPiece, type ConflictRun } from "./conflict-runs";
import type { VersionPart } from "./studio-note";

/*
 * Word and Spectra both changed the same parts. Like a version in History, the
 * comparison is laid over the page and read in the document's own type, with
 * equations drawn as the editor draws them: each part shows Spectra's version
 * above the other app's, the words they don't share tinted. A choice is made
 * per part, or once for all of them; the page underneath is untouched until
 * the server has every choice.
 */

export type ConflictStagePreview = {
  regionId: string;
  spectra?: string | null;
  external?: string | null;
  externalBlock?: { text?: string; inlineContent?: ConflictRun[] };
  spectraBlock?: { text?: string; inlineContent?: ConflictRun[] };
};

function Pieces({ pieces, changed, side }: { pieces: readonly ConflictPiece[]; changed: readonly TextSpan[]; side: "spectra" | "word" }) {
  return pieces.map((piece, index) => {
    if (piece.kind === "equation" || piece.kind === "image") {
      const isChanged = changed.some((span) => span.start < piece.end && span.end > piece.start);
      const atom = piece.kind === "equation" ? (
        <span
          className="conflict-equation"
          data-display={piece.display || undefined}
          dangerouslySetInnerHTML={{ __html: equationHtml(piece.latex, piece.display) }}
        />
      ) : (
        <span className="conflict-image">{piece.alt ? `Picture: ${piece.alt}` : "Picture"}</span>
      );
      return isChanged ? (
        <mark key={index} className="conflict-mark" data-side={side}>
          {atom}
        </mark>
      ) : (
        <span key={index}>{atom}</span>
      );
    }
    const style: CSSProperties = {
      ...(piece.bold ? { fontWeight: 700 } : {}),
      ...(piece.italic ? { fontStyle: "italic" } : {}),
      ...(piece.underline || piece.href || piece.strike
        ? { textDecorationLine: [piece.underline || piece.href ? "underline" : "", piece.strike ? "line-through" : ""].join(" ").trim() }
        : {}),
    };
    return (
      <span key={index} style={style}>
        {splitByChanges(piece, changed).map((part, at) =>
          part.changed ? (
            <mark key={at} className="conflict-mark" data-side={side}>
              {piece.text.slice(part.from, part.to)}
            </mark>
          ) : (
            piece.text.slice(part.from, part.to)
          ),
        )}
      </span>
    );
  });
}

const ConflictPart = memo(function ConflictPart({
  preview,
  index,
  application,
  choice,
  onChoose,
}: {
  preview: ConflictStagePreview;
  index: number;
  application: string;
  choice?: VersionPart;
  onChoose?: (regionId: string, part: VersionPart) => void;
}) {
  const compared = useMemo(
    () =>
      compareConflictRuns(
        { runs: preview.spectraBlock?.inlineContent, text: preview.spectraBlock?.text ?? preview.spectra ?? "" },
        { runs: preview.externalBlock?.inlineContent, text: preview.externalBlock?.text ?? preview.external ?? "" },
      ),
    [preview],
  );
  const missing = (text: string | null | undefined) => (text === "Deleted" ? "Deleted here" : "Empty");
  return (
    <li className="conflict-part" data-chosen={choice}>
      <div className="conflict-part-label">Part {index + 1}</div>
      <div className="conflict-version" data-side="spectra">
        <span className="conflict-version-name">Spectra</span>
        <p className="conflict-text">
          {compared.spectra.empty ? <em>{missing(preview.spectra)}</em> : <Pieces pieces={compared.spectra.pieces} changed={compared.spectra.changed} side="spectra" />}
        </p>
      </div>
      <div className="conflict-version" data-side="word">
        <span className="conflict-version-name">{application}</span>
        <p className="conflict-text">
          {compared.external.empty ? <em>{missing(preview.external)}</em> : <Pieces pieces={compared.external.pieces} changed={compared.external.changed} side="word" />}
        </p>
      </div>
      {onChoose ? (
        <div className="conflict-choices" role="radiogroup" aria-label={`Which version part ${index + 1} keeps`}>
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
    </li>
  );
});

export function ConflictStage({
  previews,
  application,
  chosen,
  onChoose,
  onUseAll,
  busy,
  fills,
  style,
  typeFrom,
  onClose,
}: {
  previews: readonly ConflictStagePreview[];
  application: string;
  chosen?: Readonly<Record<string, VersionPart>>;
  /** Present when each part can be chosen on its own. */
  onChoose?: (regionId: string, part: VersionPart) => void;
  onUseAll?: (side: "spectra" | "word") => void;
  busy: "spectra" | "word" | null;
  /** So little room that this takes the whole work and offers the way back. */
  fills: boolean;
  style?: CSSProperties;
  /** The editor's page, whose type the comparison borrows. */
  typeFrom?: () => HTMLElement | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  // Read in the document's own type: the font, size and leading of a paragraph on the page.
  useLayoutEffect(() => {
    const paragraph = typeFrom?.()?.querySelector<HTMLElement>(".ProseMirror p");
    const stage = ref.current;
    if (!paragraph || !stage) return;
    const type = getComputedStyle(paragraph);
    stage.style.setProperty("--conflict-font", type.fontFamily);
    stage.style.setProperty("--conflict-size", type.fontSize);
    stage.style.setProperty("--conflict-leading", type.lineHeight);
  }, [typeFrom]);
  const done = previews.filter((preview) => chosen?.[preview.regionId]).length;
  const count = previews.length;
  return (
    <section ref={ref} className="version-stage conflict-stage" data-fills={fills || undefined} style={style} aria-label={`Changed in both ${application} and Spectra`}>
      <IslandMark kind="inert" />
      <header className="version-stage-head conflict-stage-head">
        {fills ? <IconButton icon={<ArrowLeft className="size-4" />} label="Back to the document" onClick={onClose} size="compact" /> : null}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-caption font-semibold text-[var(--text-primary)]">
            {count === 1 ? `${application} and Spectra both changed this part` : `${application} and Spectra both changed ${count} parts`}
          </h2>
          <p className="truncate text-micro text-[var(--text-tertiary)]">
            {onChoose && count > 1
              ? `Choose a version for each part, or one for all of them. ${done} of ${count} chosen.`
              : "Choose which version to keep."}
          </p>
        </div>
        {onUseAll ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => onUseAll("word")}>
              {busy === "word" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {count > 1 ? `Use ${application}'s for all` : `Use ${application}'s`}
            </Button>
            <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => onUseAll("spectra")}>
              {busy === "spectra" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {count > 1 ? "Use Spectra's for all" : "Use Spectra's"}
            </Button>
          </div>
        ) : null}
        {fills ? null : <IconButton icon={<X className="size-4" />} label="Close the comparison" onClick={onClose} size="compact" />}
      </header>
      {onChoose && count > 1 ? (
        <ol className="version-pips conflict-stage-pips" aria-label={`${done} of ${count} chosen`}>
          {previews.map((preview) => (
            <li key={preview.regionId} data-chosen={chosen?.[preview.regionId]} />
          ))}
        </ol>
      ) : null}
      <div className="version-stage-body">
        <ol className="conflict-page">
          {previews.map((preview, index) => (
            <ConflictPart
              key={preview.regionId}
              preview={preview}
              index={index}
              application={application}
              choice={chosen?.[preview.regionId]}
              onChoose={onChoose}
            />
          ))}
        </ol>
      </div>
    </section>
  );
}
