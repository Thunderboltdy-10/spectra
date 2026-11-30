"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../../convex/_generated/api";
import { taskPlanName } from "../../../../../shared/planner-provider-refresh";
import { useAuthedArgs } from "../../data/use-authed-args";
import { spectraBus } from "../../events";
import type { CalendarItem } from "../domain/model";
import { planWorkId } from "./calendar-plans";

/*
 * What a person added themselves (an event, a task) is a row, not an artifact
 * (docs/workspace/04, "Tasks are items"). Its title and notes are written in
 * place, in the card on the Calendar and the row on Tasks, and saved when the
 * field is left. A short glow along the field says it saved.
 */

/** Whether an item is one the person added and can change here. */
export function isOwnEntry(item: Pick<CalendarItem, "id" | "kind" | "sourceLocked" | "source" | "outside" | "planArtifactId" | "planTaskId" | "linkedWorkIds">) {
  return (
    ["personal_event", "task", "milestone", "reminder"].includes(item.kind) &&
    !item.sourceLocked &&
    !item.source &&
    !item.outside &&
    !item.id.startsWith("lesson:") &&
    !planWorkId(item as CalendarItem)
  );
}

/** Notes written in an editor before (HTML) are shown as they are; plain notes are written here. */
export function richNotes(notes: string | undefined) {
  return Boolean(notes && /<\/?[a-z][^>]*>/i.test(notes));
}

function useSavedGlow() {
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(0), 900);
    return () => window.clearTimeout(timer);
  }, [saved]);
  return [saved > 0, () => setSaved((value) => value + 1)] as const;
}

/**
 * Sends a field's text once: when the field is left, or when it goes away still
 * changed (pressing elsewhere can close the card or row before the field hears
 * it was left).
 */
function useSaveOnce(value: string, onSave: (next: string) => Promise<unknown>, flash: () => void, reset: () => void) {
  const sent = useRef(value);
  const latest = useRef({ onSave, draft: value });
  useEffect(() => {
    sent.current = value;
    latest.current.draft = value;
  }, [value]);
  useEffect(() => {
    latest.current.onSave = onSave;
  });
  useEffect(
    () => () => {
      const { draft, onSave: send } = latest.current;
      if (draft !== sent.current) void send(draft).catch(() => {});
    },
    [],
  );
  return {
    track(draft: string) {
      latest.current.draft = draft;
    },
    save(next: string) {
      latest.current.draft = next;
      if (next === sent.current) return;
      const before = sent.current;
      sent.current = next;
      void latest.current.onSave(next).then(flash, () => {
        sent.current = before;
        latest.current.draft = before;
        reset();
      });
    },
  };
}

export function OwnTitle({ value, done, onSave, className }: { value: string; done?: boolean; onSave: (title: string) => Promise<unknown>; className?: string }) {
  const [draft, setDraft] = useState(value);
  const [glow, flash] = useSavedGlow();
  const ref = useRef<HTMLTextAreaElement>(null);
  const once = useSaveOnce(value, onSave, flash, () => setDraft(value));
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [draft]);
  // An emptied title keeps the one it had.
  const clean = (text: string) => text.replace(/\s+/g, " ").trim() || value;
  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label="Title"
      value={draft}
      spellCheck={false}
      className={cn("own-field own-title", done && "is-done", className)}
      data-saved={glow || undefined}
      onChange={(event) => {
        const next = event.target.value.replace(/\n/g, "");
        setDraft(next);
        once.track(clean(next));
      }}
      onBlur={() => {
        const next = clean(draft);
        if (next !== draft) setDraft(next);
        once.save(next);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "Escape") {
          setDraft(value);
          once.track(value);
          event.stopPropagation();
          requestAnimationFrame(() => ref.current?.blur());
        }
      }}
    />
  );
}

export function OwnNotes({ value, onSave, className }: { value: string; onSave: (notes: string) => Promise<unknown>; className?: string }) {
  const [draft, setDraft] = useState(value);
  const [glow, flash] = useSavedGlow();
  const ref = useRef<HTMLTextAreaElement>(null);
  const once = useSaveOnce(value.trim(), onSave, flash, () => setDraft(value));
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 220)}px`;
  }, [draft]);
  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label="Notes"
      placeholder="Add notes"
      value={draft}
      maxLength={20_000}
      className={cn("own-field own-notes", className)}
      data-saved={glow || undefined}
      onChange={(event) => {
        setDraft(event.target.value);
        once.track(event.target.value.trim());
      }}
      onBlur={() => once.save(draft.trim())}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setDraft(value);
          once.track(value.trim());
          event.stopPropagation();
          requestAnimationFrame(() => ref.current?.blur());
        }
      }}
    />
  );
}

/** Tells the button when one of the linked works is this task's plan. */
function PlanProbe({ workId, name, onFound }: { workId: string; name: string; onFound: (workId: string) => void }) {
  const placement = useQuery(api.orgTree.placementForSource, useAuthedArgs({ kind: "work" as const, sourceId: workId }));
  const found = (placement?.node as { name?: string } | undefined)?.name === name;
  useEffect(() => {
    if (found) onFound(workId);
  }, [found, workId, onFound]);
  return null;
}

/**
 * "Make a plan for this": a Plan beside the task, opened in the Side. Once the
 * plan is linked, the same button opens it.
 */
export function MakePlanButton({ title, linked, onPlan, className }: { title: string; linked: string[]; onPlan: () => Promise<unknown>; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<string | null>(null);
  const shown = plan && linked.includes(plan) ? plan : null;
  return (
    <>
      {linked.slice(0, 8).map((workId) => (
        <PlanProbe key={workId} workId={workId} name={taskPlanName(title)} onFound={setPlan} />
      ))}
      <button
        type="button"
        className={cn("own-plan", className)}
        data-busy={busy || undefined}
        disabled={busy}
        data-life-launch
        onClick={() => {
          if (shown) return void spectraBus.command("work.open", { workId: shown, surface: "panel" });
          setBusy(true);
          void onPlan().finally(() => setBusy(false));
        }}
      >
        <Icon name={shown ? "openSide" : "board"} size={14} />
        {shown ? "Open the plan" : "Make a plan for this"}
      </button>
    </>
  );
}
