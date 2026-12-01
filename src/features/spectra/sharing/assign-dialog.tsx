"use client";

import { useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import { ClipboardCheck, Loader2, Users } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { DayField, TimeField } from "@/components/ui/when-fields";
import { todayKey, type DayKey } from "@/components/ui/when";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { workspaceInk } from "../organization/node-identity";
import { errorWords } from "./sharing-words";

/*
 * Assign to… (11-sharing.md, "Creating one"): a title, a few words of
 * instructions, a due time or none, and the classes and groups the person
 * leads. Each member gets their own copy the first time they open it; the
 * leader's original stays theirs. The same sheet edits an assignment, where
 * the classes are already chosen.
 */

type Edit = { assignmentId: Id<"assignments">; title: string; instructions?: string; dueAt?: number };

const dayOf = (at: number): DayKey => {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const timeOf = (at: number) => {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};
/** A local day and time of day as an instant; no time means the end of that day. */
const instantOf = (day: DayKey, time: string) => new Date(`${day}T${time || "23:59"}:00`).getTime();

export function AssignDialog({
  open,
  artifact,
  edit,
  onClose,
}: {
  open: boolean;
  /** The artifact to assign (when creating). */
  artifact?: { _id: string; title: string; blueprintKey: string };
  /** The assignment to change (when editing). */
  edit?: Edit;
  onClose: () => void;
}) {
  const router = useRouter();
  const targets = useQuery(api.sentCopies.targets, useAuthedArgs(edit ? "skip" : {}));
  const create = useMutation(api.assignments.create);
  const update = useMutation(api.assignments.update);
  const [title, setTitle] = useState(edit?.title ?? artifact?.title ?? "");
  const [instructions, setInstructions] = useState(edit?.instructions ?? "");
  const [day, setDay] = useState<DayKey | "">(edit?.dueAt ? dayOf(edit.dueAt) : "");
  const [time, setTime] = useState(edit?.dueAt ? timeOf(edit.dueAt) : "");
  const [places, setPlaces] = useState<Set<string>>(new Set());
  const [answersOnly, setAnswersOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const led = (targets ?? []).filter((place) => place.leader);
  const ready = title.trim().length > 0 && (edit ? true : places.size > 0);
  const toggle = (id: string) =>
    setPlaces((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    const dueAt = day ? instantOf(day, time) : undefined;
    try {
      if (edit) {
        await update({ assignmentId: edit.assignmentId, title, instructions, dueAt: dueAt ?? null });
        toast.success("Saved. Everyone sees the change.");
        onClose();
        return;
      }
      if (!artifact) return;
      const result = await create({
        artifactId: artifact._id as Id<"spectraArtifacts">,
        workspaceIds: [...places] as Id<"spectraWorkspaces">[],
        title,
        ...(instructions.trim() ? { instructions } : {}),
        ...(dueAt ? { dueAt } : {}),
        ...(artifact.blueprintKey === "document" ? { answersOnly } : {}),
      });
      toast.success(places.size === 1 ? "Assigned." : `Assigned to ${places.size} classes.`);
      onClose();
      const first = result.assignmentIds[0];
      if (first) router.push(`/assignments/${first}`);
    } catch (error) {
      toast.error(errorWords(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="assign-dialog max-w-[520px] gap-0 p-0">
        <header className="share-head">
          <DialogTitle className="share-head-title">{edit ? "Edit assignment" : "Assign to a class"}</DialogTitle>
          <DialogDescription className="share-quiet">
            {edit
              ? "Changes reach everyone at once. Copies people already have stay as they are."
              : "Each person gets their own copy the first time they open it. Your original stays yours."}
          </DialogDescription>
        </header>
        <div className="share-body assign-body">
          <label className="assign-field">
            <span>Title</span>
            <Input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} autoFocus />
          </label>
          <label className="assign-field">
            <span>Instructions</span>
            <Textarea value={instructions} maxLength={4000} rows={3} onChange={(event) => setInstructions(event.target.value)} placeholder="What to do, in a sentence or two" />
          </label>
          <div className="assign-field">
            <span>Due</span>
            <div className="assign-due">
              <DayField label="Due day" value={day} onChange={setDay} min={todayKey()} placeholder="No due date" />
              {day ? <TimeField label="Due time" value={time} onChange={setTime} placeholder="End of the day" /> : null}
              {day ? (
                <button type="button" className="today-link" onClick={() => { setDay(""); setTime(""); }}>
                  No due date
                </button>
              ) : null}
            </div>
          </div>
          {edit ? null : (
            <div className="assign-field">
              <span>Classes and groups</span>
              {targets === undefined ? (
                <div className="assign-places-ghost" aria-hidden />
              ) : led.length ? (
                <div className="send-copy-places" role="group" aria-label="Classes and groups you lead">
                  {led.map((place) => (
                    <button
                      key={place.workspaceId}
                      type="button"
                      className="send-copy-chip"
                      aria-pressed={places.has(place.workspaceId)}
                      style={{ "--place-ink": workspaceInk(place.color) } as CSSProperties}
                      onClick={() => toggle(place.workspaceId)}
                    >
                      <span aria-hidden className="send-copy-chip-dot" />
                      {place.title}
                      <span className="send-copy-chip-count">{place.people}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="share-quiet">
                  <Users className="size-3.5" aria-hidden /> Assignments go to classes and groups you lead. Share one of your workspaces with people first.
                </p>
              )}
            </div>
          )}
          {!edit && artifact?.blueprintKey === "document" ? (
            <label className="share-switch-row assign-lock">
              <span>
                Only the answer boxes can be edited
                <span className="share-quiet">Everything else in their copy stays as you wrote it.</span>
              </span>
              <Switch checked={answersOnly} onCheckedChange={setAnswersOnly} aria-label="Only the answer boxes can be edited" />
            </label>
          ) : null}
        </div>
        <footer className="assign-foot">
          <Button variant="ghost" size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="md" disabled={!ready || saving} onClick={() => void submit()}>
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : <ClipboardCheck className="size-3.5" />}
            {edit ? "Save" : "Assign"}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
