"use client";

import type { CSSProperties } from "react";
import { ColorField } from "@/components/ui/color-picker";
import { Loader2, CheckCircle2, Plus, Trash2 } from "@/components/icons/glyph-icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import type { WorkspaceMotifKey } from "../../../../shared/workspace-motifs";
import { WORKSPACE_INKS, workspaceInk } from "../organization/node-identity";
import { CoverNameField, EngravingPicker, useEngravingFor } from "../organization/workspace-engraving";

/**
 * The shell's modal dialogs, one voice (ARCHITECTURE-PLATFORM §3).
 *
 * These were four hand-rolled overlays stacked at z-[90/94/95/96] inside the
 * workbench frame — sibling layers that forced the composer to z-index 220,
 * each with a bespoke scrim, bespoke buttons, and no focus trap. They are now
 * portalled through the Dialog primitive at the `modal` layer; copy and
 * behavior are unchanged. A shell dialog is never invented per call site
 * again: it lives here or it does not exist.
 */

export function WorkspaceDeleteDialog({
  open,
  workspaceTitle,
  confirmation,
  onConfirmationChange,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  workspaceTitle: string;
  confirmation: string;
  onConfirmationChange: (value: string) => void;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const requiredSentence = `Remove ${workspaceTitle} permanently`;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-[min(480px,calc(100vw-32px))] gap-0 p-5">
        <DialogTitle>Permanently remove {workspaceTitle}?</DialogTitle>
        <DialogDescription className="mt-2">
          This removes the workspace and its placements. Your artifact, threads, and AI run history remain available and are never deleted with their
          workspace.
        </DialogDescription>
        <div className="mt-4">
          <Field label={<TypeSentence sentence={requiredSentence} />}>
            <Input
              autoFocus
              aria-label="Workspace deletion confirmation"
              value={confirmation}
              onChange={(event) => onConfirmationChange(event.target.value)}
            />
          </Field>
        </div>
        <DialogFooter className="mt-4">
          <Button variant="secondary" size="md" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="md"
            disabled={confirmation !== requiredSentence || busy}
            onClick={onConfirm}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Trash2 className="size-4" />
            )}
            Delete permanently
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TypeSentence({ sentence }: { sentence: string }) {
  return (
    <>
      Type <span className="select-all font-mono font-medium">{sentence}</span>
    </>
  );
}

/** The colour a workspace carries through the Library and its rail. */
export function WorkspaceColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const current = workspaceInk(value);
  const own = !WORKSPACE_INKS.some(([ink]) => ink === current);
  return (
    <>
      <span className="text-micro font-semibold text-[var(--text-tertiary)]">Colour</span>
      <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Workspace colour">
        {WORKSPACE_INKS.map(([ink, label]) => (
          <button
            key={ink}
            type="button"
            role="radio"
            aria-checked={current === ink}
            aria-label={label}
            title={label}
            onClick={() => onChange(ink)}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-[var(--border-default)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-cyan)]"
            style={current === ink ? { borderColor: ink, boxShadow: `0 0 0 1px ${ink}` } : undefined}
          >
            <span className="size-5 rounded-full" style={{ background: ink }} />
          </button>
        ))}
        <ColorField
          value={current}
          swatches={WORKSPACE_INKS.map(([ink]) => ink)}
          names={Object.fromEntries(WORKSPACE_INKS)}
          label="Your own colour"
          className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-[var(--border-default)]"
          onPick={onChange}
        >
          {own ? <i className="color-dot" style={{ "--dot": current, width: 20, height: 20 } as CSSProperties} /> : <i className="color-dot color-dot-new" style={{ width: 20, height: 20 }} aria-hidden="true"><Plus className="size-3" /></i>}
        </ColorField>
      </div>
    </>
  );
}

export function WorkspaceEditDialog({
  open,
  motif,
  onMotifChange,
  seed,
  color,
  onColorChange,
  title,
  onTitleChange,
  description,
  onDescriptionChange,
  isClass,
  onIsClassChange,
  busy,
  onCancel,
  onSave,
}: {
  open: boolean;
  /** The engraving chosen for its cover; null follows its name. */
  motif: WorkspaceMotifKey | null;
  onMotifChange: (motif: WorkspaceMotifKey | null) => void;
  /** What its own rosette is drawn from. */
  seed?: string;
  color: string;
  onColorChange: (color: string) => void;
  title: string;
  onTitleChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  /** A class shows its tasks and tells Spectra the work in it is for that class. */
  isClass: boolean;
  onIsClassChange: (value: boolean) => void;
  busy: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  const automatic = useEngravingFor(open ? title : "");
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-[min(520px,calc(100vw-32px))] gap-0 p-5">
        <DialogTitle>Edit workspace</DialogTitle>
        <div className="mt-4">
          <CoverNameField value={title} onChange={onTitleChange} color={color} motif={motif ?? automatic} seed={seed} />
        </div>
        <div className="mt-4">
          <WorkspaceColorPicker value={color} onChange={onColorChange} />
        </div>
        <div className="mt-4">
          <span className="workspace-composer-label">Engraving</span>
          <EngravingPicker value={motif} automatic={automatic} color={color} seed={seed} onChange={onMotifChange} />
        </div>
        <div className="mt-3">
          <Field label="Description">
            <Textarea
              value={description}
              onChange={(event) => onDescriptionChange(event.target.value)}
              placeholder="Short description"
              className="min-h-[84px] resize-none"
            />
          </Field>
        </div>
        <label className="mt-4 flex cursor-pointer items-start gap-3">
          <span className="min-w-0 flex-1">
            <span className="block text-caption font-semibold text-[var(--text-primary)]">A class</span>
            <span className="mt-0.5 block text-micro text-[var(--text-secondary)]">
              Its artifacts are for one subject. Spectra reads it that way, and a class from School shows its tasks here.
            </span>
          </span>
          <Switch checked={isClass} onCheckedChange={onIsClassChange} className="mt-0.5" />
        </label>
        <DialogFooter className="mt-4">
          <Button variant="secondary" size="md" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={!title.trim() || busy}
            onClick={onSave}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TrashPurgeDialog({
  open,
  title,
  detail,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  detail: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      title={title}
      detail={detail}
      confirmLabel="Delete forever"
      destructive
      pending={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

export function ArtifactDeleteDialog({
  open,
  artifactTitle,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  artifactTitle: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      title={`Delete ${artifactTitle}?`}
      detail="This artifact, its placements, version history, and directly linked run history will be permanently removed."
      confirmLabel="Delete permanently"
      destructive
      pending={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
