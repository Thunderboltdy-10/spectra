import { SlowNote } from "@/components/ui/slow-note";
import { Skeleton } from "@/components/ui/skeleton";
import type { OfficeViewKind } from "./file-kind";

const READING: Record<OfficeViewKind | "notebook" | "file", string> = {
  document: "Reading the Word file",
  sheet: "Reading the Excel file",
  slides: "Reading the PowerPoint file",
  notebook: "Reading the OneNote page",
  file: "Getting the file",
};

/** The ghost of what is coming, at the real content's places (LIFE.md, "Load"). */
export function OfficeGhost({ kind, filename, note }: { kind: OfficeViewKind | "notebook" | "file"; filename: string; note?: string }) {
  return (
    <div role="status" aria-label={note ? `${filename}: ${note}` : `Opening ${filename}`} data-life-ghost className="file-viewer-ghost" data-kind={kind}>
      {kind === "notebook" ? (
        <>
          {/* A OneNote page: its subpages beside it, notes and ink placed freely. */}
          <span className="file-viewer-ghost-rail" data-pages>
            {[0, 1, 1, 0].map((level, index) => <Skeleton key={index} bar className="h-4" style={{ marginLeft: level * 14, width: `${88 - index * 9}%` }} />)}
          </span>
          <span className="file-viewer-ghost-notebook">
            <Skeleton bar className="h-6 w-2/5" />
            {[62, 48, 70, 38].map((width, index) => <Skeleton key={index} bar className="h-3" style={{ width: `${width}%`, marginLeft: index === 2 ? "8%" : 0 }} />)}
            <svg className="file-viewer-ghost-ink" viewBox="0 0 220 60" aria-hidden="true">
              <path d="M6 40c18-26 34-30 42-10s22 22 36 0 30-24 40-4 26 18 44 2 26-12 46-6" />
            </svg>
          </span>
        </>
      ) : kind === "slides" ? (
        <>
          <span className="file-viewer-ghost-rail">
            {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} bar className="aspect-video w-full" />)}
          </span>
          <Skeleton bar className="file-viewer-ghost-stage" />
        </>
      ) : kind === "sheet" ? (
        <span className="file-viewer-ghost-grid">
          {Array.from({ length: 12 }, (_, index) => <Skeleton key={index} bar className="h-5" style={{ width: `${92 - ((index * 13) % 28)}%` }} />)}
        </span>
      ) : kind === "document" ? (
        <span className="file-viewer-ghost-page">
          <Skeleton bar className="mb-5 h-7 w-1/2" />
          {Array.from({ length: 9 }, (_, index) => <Skeleton key={index} bar className="mb-2.5 h-3.5" style={{ width: `${96 - ((index * 17) % 34)}%` }} />)}
        </span>
      ) : (
        <Skeleton className="h-full w-full" />
      )}
      {/* OneNote's own words come at once: only it can give the page. The rest speak up only when slow. */}
      <SlowNote note={note ?? READING[kind]} now={Boolean(note)} />
    </div>
  );
}
