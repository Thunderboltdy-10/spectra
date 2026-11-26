"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { LocalRecoveryController, LocalRecoveryInspection, RecoveryChoice } from "../collaboration/recovery-controller";
import { foldUnchanged, wordDiff, type WordDiffSegment } from "../collaboration/word-diff";
import { downloadDocumentBlob } from "./artifact-studio-file-utils";

const SIDES: RecoveryChoice[] = ["mine", "theirs"];

function Words({ segments, changed }: { segments: WordDiffSegment[]; changed: "added" | "removed" }) {
  const shown = segments.filter((segment) => segment.kind === "same" || segment.kind === changed);
  if (!shown.some((segment) => segment.text.trim())) return <em>Nothing here</em>;
  return shown.map((segment, index) =>
    segment.kind === "same" ? <span key={index}>{segment.text}</span> : <mark key={index}>{segment.text}</mark>);
}

/**
 * The same words were changed here and somewhere else. Everything the two
 * versions do not disagree on is already put together; this asks only about
 * the rest, with the newer edit (the one made here) picked to start with.
 */
export function VersionChoice({
  controller,
  open,
  onOpenChange,
  otherSide,
}: {
  controller: LocalRecoveryController;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the other version comes from, such as Word. */
  otherSide?: string;
}) {
  const { recovery, inspectLocalRecovery } = controller;
  const branchId = recovery.activeBranchId;
  const [inspection, setInspection] = useState<LocalRecoveryInspection | null>(null);
  const [choices, setChoices] = useState<Record<string, RecoveryChoice>>({});
  const [busy, setBusy] = useState<"save" | "export" | null>(null);
  const [error, setError] = useState<string>();
  const inspect = useRef(inspectLocalRecovery);
  inspect.current = inspectLocalRecovery;

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!branchId) return;
    try {
      const result = await inspect.current(branchId, { signal });
      if (signal?.aborted) return;
      setInspection(result);
      setChoices((current) => Object.fromEntries(result.previews.map((preview) => [preview.regionId, current[preview.regionId] ?? "mine"])));
    } catch {
      if (!signal?.aborted) setError("The two versions could not be read. Try again in a moment; both are kept.");
    }
  }, [branchId]);

  useEffect(() => {
    if (!open) {
      setInspection(null);
      setError(undefined);
      return;
    }
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load, open]);

  const names: Record<RecoveryChoice, string> = {
    mine: "Written here",
    theirs: otherSide ? `From ${otherSide}` : "Saved version",
  };
  const previews = inspection?.previews ?? [];
  const anchor = inspection?.branch.currentAnchor;
  const choose = (side: RecoveryChoice) => setChoices(Object.fromEntries(previews.map((preview) => [preview.regionId, side])));

  async function save() {
    if (!anchor || busy) return;
    setBusy("save");
    setError(undefined);
    try {
      await controller.resolveLocalConflict({ choices, expectedCurrentAnchor: anchor });
      onOpenChange(false);
    } catch (cause) {
      const changed = /LOCAL_RECOVERY_(CURRENT|GENERATION)_CHANGED/.test(String(cause));
      setError(changed
        ? "The other version changed just now. Here is how it reads: check your choice and save again."
        : "Your choice could not be saved. Both versions are still kept; try again in a moment.");
      if (changed) await load();
    } finally {
      setBusy(null);
    }
  }

  async function exportDraft() {
    if (!branchId || busy) return;
    setBusy("export");
    try {
      const result = await controller.exportLocalRecovery(branchId);
      downloadDocumentBlob(result.fileName, result.blob);
    } catch {
      setError("The copy could not be made. Your version is still kept here.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="version-choice max-h-[85dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{previews.length > 1 ? `${previews.length} parts have two versions` : "This part has two versions"}</DialogTitle>
          <DialogDescription>
            The same words were changed here and {otherSide ? `in ${otherSide}` : "somewhere else"}. Pick what to keep; every other change from both is kept. What you leave stays in {Object.values(choices).includes("theirs") ? "Local drafts" : "Version history"}.
          </DialogDescription>
        </DialogHeader>
        {!inspection && !error ? <p role="status" className="text-caption text-[var(--text-secondary)]">Reading both versions…</p> : null}
        {previews.length > 1 ? (
          <div className="version-choice-all">
            {SIDES.map((side) => (
              <Button key={side} size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => choose(side)}>
                {side === "mine" ? "Keep all written here" : otherSide ? `Keep all from ${otherSide}` : "Keep all saved"}
              </Button>
            ))}
          </div>
        ) : null}
        {previews.map((preview) => {
          const segments = foldUnchanged(wordDiff(preview.current ?? "", preview.draft));
          return (
            <fieldset key={preview.regionId} className="version-choice-part" disabled={Boolean(busy)}>
              <legend className={previews.length === 1 ? "sr-only" : undefined}>{preview.label}</legend>
              {SIDES.map((side) => (
                <label key={side} data-chosen={choices[preview.regionId] === side || undefined}>
                  <span>
                    <input
                      type="radio"
                      name={`version-${preview.regionId}`}
                      checked={choices[preview.regionId] === side}
                      onChange={() => setChoices((current) => ({ ...current, [preview.regionId]: side }))}
                    />
                    {names[side]}
                  </span>
                  <p><Words segments={segments} changed={side === "mine" ? "added" : "removed"} /></p>
                </label>
              ))}
            </fieldset>
          );
        })}
        {error ? <p role="alert" className="text-caption text-[var(--text-secondary)]">{error}</p> : null}
        <div className="version-choice-foot">
          {error && !inspection ? <Button size="sm" onClick={() => { setError(undefined); void load(); }}>Try again</Button> : null}
          <Button size="sm" variant="ghost" disabled={Boolean(busy) || !inspection} onClick={() => void exportDraft()}>
            {busy === "export" ? "Preparing…" : "Download what’s written here"}
          </Button>
          <Button size="sm" variant="primary" disabled={Boolean(busy) || !anchor || !previews.length} onClick={() => void save()}>
            {busy === "save" ? "Saving…" : previews.length > 1 ? "Keep these" : "Keep this version"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
