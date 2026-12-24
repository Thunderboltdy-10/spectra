"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { Archive, Check, FileText, Loader2 } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { downloadDocumentBlob } from "../components/artifact-studio-file-utils";
import { printerOf } from "../files/printers";
import { exportPlan, OFFICE_EXTENSION, skippedWords, type ExportFormat, type ExportKind, type ExportPacking, type ExportWork } from "../files/export-plan";

/*
 * Export (10-sequence, Phase 7 "Writing"): one or many works as PDF or as
 * their Office files, in one file or a zip. The choice is two pictures, not a
 * form: the paper they become, and whether it is one sheet or a bundle.
 */

/** Works that print themselves as they read: a deck, or a document that is open. */
const printable = (work: ExportWork) => work.kind === "presentation" || printerOf(work.artifactId) !== undefined;

export function ExportDialog({ works, name, onClose }: { works: readonly ExportWork[]; name: string; onClose: () => void }) {
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [packing, setPacking] = useState<ExportPacking>("one");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [finished, setFinished] = useState(false);
  const plan = useMemo(() => exportPlan(works, format), [works, format]);
  const many = plan.ready.length > 1;
  const packed: ExportPacking = plan.canBeOne ? packing : "zip";
  const officeTags = [...new Set(plan.ready.map((work) => OFFICE_EXTENSION[work.kind as ExportKind]))];
  const busy = progress !== null && !finished;

  const run = async () => {
    if (busy || !plan.ready.length) return;
    setProgress({ done: 0, total: plan.ready.length });
    try {
      const { exportWorks, printWork } = await import("../files/export-works");
      // One work reads best from the browser's own printer: its words stay words, sharp at any size.
      if (format === "pdf" && plan.ready.length === 1 && (await printWork(plan.ready[0]!))) return onClose();
      const result = await exportWorks(works, { format, packing: packed, name, onProgress: (done, total) => setProgress({ done, total }) });
      // Closing the browser's "Save as" leaves the choice open; nothing was exported.
      if (!(await downloadDocumentBlob(result.name, result.blob))) return setProgress(null);
      setFinished(true);
      const said = result.count === 1 ? `Exported ${result.name}` : `Exported ${result.count} items`;
      // What the file leaves out is said, not left for the person to find.
      if (result.notes?.length) toast.warning(said, { description: result.notes.join(" ") });
      else toast.success(said);
      window.setTimeout(onClose, 650);
    } catch (error) {
      setProgress(null);
      toast.error(error instanceof Error && error.message ? error.message : "The export didn’t finish. Try again.");
    }
  };

  const fill = progress ? progress.done / Math.max(1, progress.total) : 0;
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="export-dialog max-w-[500px] gap-0 p-0">
        <header className="share-head">
          <DialogTitle className="share-head-title">{works.length === 1 ? `Export “${works[0]!.title || "Untitled"}”` : `Export ${works.length} items`}</DialogTitle>
          <DialogDescription className="share-quiet">Saved to this computer.</DialogDescription>
        </header>
        <div className="export-body">
          <div className="export-choices" role="radiogroup" aria-label="Format">
            <FormatCard active={format === "pdf"} onSelect={() => setFormat("pdf")} label="PDF" detail="Pages to read or print" tags={["pdf"]} />
            <FormatCard
              active={format === "office"}
              onSelect={() => setFormat("office")}
              label="Office"
              detail={plan.officeNames.length ? plan.officeNames.join(", ") : "Word, PowerPoint, Excel"}
              tags={officeTags.length ? officeTags : ["docx"]}
            />
          </div>
          {many ? (
            <div className="export-packing" role="radiogroup" aria-label="Files">
              <PackOption active={packed === "one"} disabled={!plan.canBeOne} onSelect={() => setPacking("one")} icon={<FileText aria-hidden />} label="One file" />
              <PackOption active={packed === "zip"} onSelect={() => setPacking("zip")} icon={<Archive aria-hidden />} label="A zip, one file each" />
            </div>
          ) : null}
          {format === "pdf" && plan.ready.length === 1 && printable(plan.ready[0]!) ? <p className="export-note">Your browser’s print window opens. Choose “Save as PDF” there.</p> : null}
          {many && !plan.canBeOne ? <p className="export-note">Only documents join into one Office file, so these go in a zip.</p> : null}
          {skippedWords(plan.skipped) ? <p className="export-note">{skippedWords(plan.skipped)}</p> : null}
        </div>
        <footer className="assign-foot">
          <Button variant="ghost" size="md" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="md"
            className="export-go"
            data-finished={finished || undefined}
            style={{ "--export-fill": fill } as CSSProperties}
            disabled={busy || !plan.ready.length}
            onClick={() => void run()}
          >
            {finished ? <Check aria-hidden /> : busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {finished ? "Exported" : busy && progress && progress.total > 1 ? `Exporting ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : busy ? "Exporting" : "Export"}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function FormatCard({ active, onSelect, label, detail, tags }: { active: boolean; onSelect: () => void; label: string; detail: string; tags: string[] }) {
  return (
    <button type="button" role="radio" aria-checked={active} className="export-card" data-active={active || undefined} onClick={onSelect}>
      <span className="export-paper" aria-hidden>
        {tags.slice(0, 3).map((tag, index) => (
          <span key={tag} className="export-sheet" data-tag={tag} style={{ "--sheet-index": index } as CSSProperties}>
            <span className="export-sheet-lines" />
            <span className="export-sheet-tag">{tag.toUpperCase()}</span>
          </span>
        ))}
      </span>
      <span className="export-card-label">{label}</span>
      <span className="export-card-detail">{detail}</span>
    </button>
  );
}

function PackOption({ active, disabled, onSelect, icon, label }: { active: boolean; disabled?: boolean; onSelect: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" role="radio" aria-checked={active} disabled={disabled} className="export-pack" data-active={active || undefined} onClick={onSelect}>
      {icon}
      {label}
    </button>
  );
}
