"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, Loader2 } from "@/components/icons/glyph-icons";
import { GhostLines } from "@/components/ui/skeleton";
import { SuggestInput } from "@/components/ui/suggest-input";
import {
  embedSections,
  hasSections,
  sectionNoun,
  sheetGraphs,
  sheetRange,
  withEmbedShown,
  type EmbedShown,
} from "../../../../shared/embed-sections";
import type { SpectraArtifact, SpectraArtifactEmbed } from "../data/api";
import { embeddedFileKind } from "../files/file-kind";
import { EmbedFace } from "./artifact-embed-faces";
import { sheetRanges, useWorkContent } from "./use-embed-content";
import { workCardStyle } from "./work-card";

/** What the chooser needs to know of a work. */
export type EmbeddableWork = Pick<SpectraArtifact, "_id" | "blueprintKey" | "title" | "updatedAt" | "nativeFormat">;

const WHOLE: EmbedShown = { show: "one", sections: [] };
const MOST_PAGES = 400;

/** Whether there is something to choose of it: parts, graphs, cells or a file's pages. */
export function hasChoice(work: Pick<EmbeddableWork, "blueprintKey" | "title" | "nativeFormat">) {
  return hasSections(work.blueprintKey) || (work.blueprintKey === "resource" && embeddedFileKind(work.title, work.nativeFormat) === "pdf");
}

/** The work as an embed that isn't placed yet, so the picture is the real thing. */
export function pretendEmbed(work: EmbeddableWork, shown: EmbedShown, content: unknown): SpectraArtifactEmbed {
  return {
    embedId: `preview:${work._id}`,
    state: "ready",
    mode: "compact",
    interaction: "read",
    versionPolicy: "live",
    displayPreferences: withEmbedShown({}, shown),
    source: {
      artifactId: work._id,
      blueprintKey: work.blueprintKey,
      title: work.title,
      nativeFormat: work.nativeFormat,
      updatedAt: work.updatedAt,
      snapshot: { content },
    },
  } as unknown as SpectraArtifactEmbed;
}

const same = (a: EmbedShown, b: EmbedShown) =>
  a.show === b.show && a.range === b.range && a.chart === b.chart && a.sections.join("\n") === b.sections.join("\n");

type Row = { key: string; label: string; detail?: string; shown: EmbedShown };

/** One of several, as a row that can be pressed. */
function Rows({ name, title, rows, value, onChoose }: { name: string; title?: string; rows: readonly Row[]; value: EmbedShown; onChoose: (shown: EmbedShown) => void }) {
  if (!rows.length) return null;
  return (
    <fieldset className="embed-show-group">
      {title ? <legend>{title}</legend> : null}
      {rows.map((row) => (
        <label key={row.key}>
          <input type="radio" name={name} checked={same(value, row.shown)} onChange={() => onChoose(row.shown)} />
          <span>{row.label}</span>
          {row.detail ? <small>{row.detail}</small> : null}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * What of an artifact a place shows, chosen beside a live picture of it: one
 * part at a time, all of them, the ones ticked, or of a spreadsheet one of its
 * graphs, tables or any cells. The same everywhere something is embedded.
 */
export function EmbedShowChooser({
  work,
  initial = WHOLE,
  busy = false,
  action = "Embed",
  onBack,
  onEmbed,
}: {
  work: EmbeddableWork;
  /** What it shows now, when it stands somewhere already. */
  initial?: EmbedShown;
  busy?: boolean;
  /** What the button says. */
  action?: string;
  onBack?: () => void;
  onEmbed: (shown: EmbedShown) => void;
}) {
  const type = work.blueprintKey;
  const content = useWorkContent(work);
  const [shown, setShown] = useState<EmbedShown>(initial);
  const [cells, setCells] = useState(initial.range ?? "");
  const [pages, setPages] = useState(0);
  const file = type === "resource";
  const reading = content === null && !file;
  const parts = useMemo(
    () => (file ? Array.from({ length: Math.min(MOST_PAGES, pages) }, (_, index) => ({ id: String(index + 1), name: `Page ${index + 1}` })) : embedSections(type, content ?? {})),
    [content, file, pages, type],
  );
  const sheet = type === "sheets";
  const graphs = useMemo(() => (sheet ? sheetGraphs(content ?? {}) : []), [content, sheet]);
  const ranges = useMemo(() => (sheet ? sheetRanges(content ?? null) : []), [content, sheet]);
  const noun = sectionNoun(type, true);
  const many = file ? "pages" : noun;
  const name = `embed-${work._id}`;
  const embed = useMemo(() => pretendEmbed(work, shown, content ?? {}), [content, shown, work]);
  const empty = shown.show === "section" && !shown.sections.length;

  const tick = (id: string, on: boolean) => {
    const next = on ? [...shown.sections, id] : shown.sections.filter((other) => other !== id);
    // In the work's own order, however they were ticked; none left is the whole again.
    const ordered = parts.filter((part) => next.includes(part.id)).map((part) => part.id);
    setShown(ordered.length ? { show: "section", sections: ordered } : WHOLE);
  };

  return (
    <div className="embed-show" style={workCardStyle(type, null, work.title, work.nativeFormat)}>
      <div className="embed-show-head">
        {onBack ? (
          <button type="button" onClick={onBack} aria-label="Back" title="Back">
            <ChevronLeft className="size-4" />
          </button>
        ) : null}
        <span>{work.title || "Untitled"}</span>
      </div>
      <div className="embed-show-body">
        <div className="embed-show-picture" data-work-card={type} aria-label="How it will look" role="group" inert>
          {reading ? <GhostLines count={4} /> : content === undefined && !file ? <p className="work-embed-empty">It couldn&apos;t be read just now. You can still embed it whole.</p> : <EmbedFace embed={embed} content={content ?? undefined} onPages={setPages} />}
        </div>
        <div className="embed-show-options">
          {sheet ? (
            <>
              <Rows
                name={name}
                title={graphs.length || ranges.length ? "Sheets" : undefined}
                rows={parts.length
                  ? [{ key: "one", label: "Every sheet, one at a time", shown: WHOLE }, ...parts.map((part) => ({ key: part.id, label: part.name, shown: { show: "section" as const, sections: [part.id] } }))]
                  : [{ key: "one", label: "The whole sheet", shown: WHOLE }]}
                value={shown}
                onChoose={setShown}
              />
              <Rows name={name} title="Graphs" rows={graphs.map((graph) => ({ key: graph.id, label: graph.name, detail: parts.length ? graph.sheet : undefined, shown: { show: "one" as const, sections: [], chart: graph.id } }))} value={shown} onChoose={setShown} />
              <fieldset className="embed-show-group">
                <legend>Only some cells</legend>
                <SuggestInput
                  options={ranges}
                  value={cells}
                  aria-label="Cells to show"
                  placeholder="Results!A1:C9"
                  onChange={(value) => {
                    setCells(value);
                    if (sheetRange(value)) setShown({ show: "one", sections: [], range: value.trim() });
                    else if (shown.range) setShown(WHOLE);
                  }}
                />
              </fieldset>
            </>
          ) : reading ? (
            <p className="inline-reference-none">Reading its {many}…</p>
          ) : parts.length < 2 ? (
            <p className="inline-reference-none">{file ? "It shows whole." : `It has only one ${sectionNoun(type)}, so it shows whole.`}</p>
          ) : (
            <>
              <Rows
                name={name}
                rows={[
                  { key: "one", label: "One at a time", shown: WHOLE },
                  ...(file ? [] : [{ key: "all", label: "All in order", shown: { show: "all" as const, sections: [] } }]),
                ]}
                value={shown}
                onChoose={setShown}
              />
              <fieldset className="embed-show-group">
                <legend>Only these {many}</legend>
                {parts.map((part, index) => (
                  <label key={part.id}>
                    <input type="checkbox" checked={shown.show === "section" && shown.sections.includes(part.id)} onChange={(event) => tick(part.id, event.target.checked)} />
                    <span>{part.name}</span>
                    {file || part.name.endsWith(` ${index + 1}`) ? null : <small>{index + 1}</small>}
                  </label>
                ))}
              </fieldset>
            </>
          )}
        </div>
      </div>
      <button type="button" className="embed-show-add" autoFocus disabled={busy || reading || empty} onClick={() => onEmbed(shown)}>
        {busy ? <Loader2 className="inline size-3.5 animate-spin" aria-label="Working" /> : action}
      </button>
    </div>
  );
}
