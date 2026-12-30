"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Columns3, FolderPlus, LoaderCircle, Plus } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { blueprintChoices } from "../components/blueprint-choices";
import { workTypeMeta } from "../artifacts/presentation";
import type { ArtifactTypeKey } from "../artifacts/types";
import { handIsActing } from "../hand/acting";

/*
 * Making an artifact (LIBRARY.md, "New"), in the same voice as adding to the
 * Calendar: name it, pick what kind of artifact it is, and see where it lands.
 * The place is the one the reader is standing in (CANON D43); it is said, not
 * asked. An empty name keeps the type's own ("New Quiz"). Library's New opens
 * it straight away, so a folder or a workspace is picked and named here too.
 */

const PLACEHOLDER: Partial<Record<ArtifactTypeKey, string>> = {
  document: "Essay plan, lab write-up, chapter notes",
  flashcard_deck: "Organic chemistry reactions, French verbs",
  quiz: "Waves and oscillations check",
  planner_task: "Hand in the history essay",
  agent: "Lab report reviewer",
  presentation: "Photosynthesis in five slides",
  sheets: "Pendulum period results",
  code: "Projectile simulator",
  whiteboard: "Cell cycle map",
};

/** A folder or a workspace: made from the same composer, named in the same field. */
type PlaceChoice = "folder" | "workspace";
type Choice = ArtifactTypeKey | PlaceChoice;

const PLACE_CHOICES: Record<PlaceChoice, { label: string; placeholder: string; hint: string; icon: typeof FolderPlus }> = {
  folder: { label: "Folder", placeholder: "Biology revision, Year 11 essays", hint: "A place to keep things together.", icon: FolderPlus },
  workspace: { label: "Space", placeholder: "Economics SL", hint: "A folder with people, a course and plans. You pick those next.", icon: Columns3 },
};
const isPlace = (choice: Choice): choice is PlaceChoice => choice === "folder" || choice === "workspace";

export function ArtifactComposer({
  open,
  kind,
  place,
  onClose,
  onCreate,
  onNewFolder,
  onNewWorkspace,
}: {
  open: boolean;
  /** The kind the reader chose to start from; they can change it here. */
  kind: ArtifactTypeKey;
  /** Where it will land, as the reader would say it. */
  place: string;
  onClose: () => void;
  /** Makes it; a rejection keeps the composer open. */
  onCreate: (kind: ArtifactTypeKey, title: string) => Promise<void>;
  /** Makes a folder here; with no name, the folder's own name field takes focus. */
  onNewFolder?: (name: string) => void;
  /** Goes on to the workspace composer, with the name typed here. */
  onNewWorkspace?: (name: string) => void;
}) {
  const [chosen, setChosen] = useState<Choice>(kind);
  // What the composer handed over to owns focus once it closes.
  const handedOff = useRef(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChosen(kind);
    setTitle("");
  }, [open, kind]);

  const placeChoices = (["folder", "workspace"] as const).filter((choice) => (choice === "folder" ? onNewFolder : onNewWorkspace));
  const look = isPlace(chosen) ? PLACE_CHOICES[chosen] : null;
  const label = isPlace(chosen) ? PLACE_CHOICES[chosen].label : workTypeMeta[chosen].label;
  const submit = () => {
    if (busy) return;
    // Spectra pressed it, for someone watching: what it makes is already on its way.
    if (handIsActing()) return onClose();
    const name = title.trim();
    if (isPlace(chosen)) {
      const next = chosen === "folder" ? onNewFolder : onNewWorkspace;
      if (!next) return;
      // A folder without a name is named where it lands; the workspace composer takes focus.
      handedOff.current = chosen === "workspace" || !name;
      onClose();
      next(name);
      return;
    }
    setBusy(true);
    void onCreate(chosen, name)
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };

  const tile = (key: Choice, name: string, mark: ReactNode, style?: CSSProperties, extra?: string) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={chosen === key}
      data-kind={key}
      data-active={chosen === key || undefined}
      onClick={() => setChosen(key)}
      className={extra ? `work-composer-kind ${extra}` : "work-composer-kind"}
      style={style}
    >
      <span aria-hidden className="work-composer-kind-mark">
        {mark}
      </span>
      <span className="work-composer-kind-name">{name}</span>
    </button>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        className="work-composer max-w-[520px] gap-0 p-5"
        onCloseAutoFocus={(event) => {
          if (handedOff.current) event.preventDefault();
          handedOff.current = false;
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="calendar-composer-head">
            <DialogTitle>New {label.toLowerCase()}</DialogTitle>
          </div>
          <input
            autoFocus
            aria-label="Name"
            placeholder={look ? look.placeholder : (PLACEHOLDER[chosen as ArtifactTypeKey] ?? `New ${label}`)}
            value={title}
            maxLength={160}
            onChange={(event) => setTitle(event.target.value)}
            className="calendar-composer-title"
          />
          <div role="radiogroup" aria-label="Kind">
            <div className="work-composer-kinds">
              {blueprintChoices.map((choice) => {
                const meta = workTypeMeta[choice.key];
                return tile(choice.key, meta.label, <Icon name={meta.glyph} size={15} />, {
                  "--kind-ink": meta.color,
                  "--kind-soft": meta.soft,
                } as CSSProperties);
              })}
            </div>
            {placeChoices.length ? (
              <div className="work-composer-kinds work-composer-others">
                {placeChoices.map((choice) => {
                  const entry = PLACE_CHOICES[choice];
                  return tile(choice, entry.label, <entry.icon className="size-[15px]" />, undefined, "work-composer-other");
                })}
              </div>
            ) : null}
          </div>
          <p className="calendar-composer-hint">
            {look ? look.hint : blueprintChoices.find((choice) => choice.key === chosen)?.description}
          </p>
          <p className="work-composer-place">
            <Icon name="folder" size={13} />
            <span className="min-w-0 truncate">Goes into {place}</span>
          </p>
          <DialogFooter className="mt-5">
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={busy}>
              {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : chosen === "workspace" ? null : <Plus className="size-3.5" />}
              {chosen === "workspace" ? "Continue" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
