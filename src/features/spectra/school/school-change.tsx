"use client";

import { useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { Icon, type IconName } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { condenseDiff, diffWords, SCHOOL_CHANGE_SHOWN_MS, type SchoolChangeField } from "../../../../shared/school-change";

/*
 * What ManageBac changed, shown after it has already been applied: the old
 * value struck, the new one beside it, and nothing else. On the task itself
 * every field; on the Calendar one slip per task, which opens it. Closing
 * either closes both.
 */

/** A due date said next to the one it replaced: only what tells them apart. */
function dueWords(at: number | undefined, other: number | undefined, timeZone: string) {
  if (at === undefined) return "No date";
  const day = (value: number) => new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).format(value);
  const time = (value: number) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(value);
  if (other === undefined) return day(at);
  if (day(at) === day(other)) return time(at);
  return time(at) === time(other) ? day(at) : `${day(at)}, ${time(at)}`;
}

function Swap({ before, after }: { before: string; after: string }) {
  return (
    <span className="school-change-swap">
      <del>{before}</del>
      <Icon name="arrowRight" size={13} className="school-change-arrow" />
      <ins>{after}</ins>
    </span>
  );
}

const FIELD: Record<SchoolChangeField["field"], { icon: IconName; label: string }> = {
  due: { icon: "calendar", label: "Due date" },
  title: { icon: "edit", label: "Title" },
  description: { icon: "document", label: "Description" },
};

function useDismiss() {
  const dismiss = useMutation(api.school.dismissChanges);
  return (projectionIds: Id<"externalProjections">[]) =>
    dismiss({ projectionIds }).catch(() => {
      toast.error("That didn't close. Try again.");
      return null;
    });
}

/** On the task: every field that changed, before and after. */
export function SchoolTaskChange({ artifactId, timeZone }: { artifactId: string; timeZone: string }) {
  const { isAuthenticated } = useConvexAuth();
  const change = useQuery(api.school.changeOfWork, isAuthenticated ? { artifactId: artifactId as Id<"spectraArtifacts"> } : "skip");
  const dismiss = useDismiss();
  const [closed, setClosed] = useState(0);
  const [opened] = useState(() => Date.now());
  if (!change || change.at <= closed || opened - change.at > SCHOOL_CHANGE_SHOWN_MS) return null;
  return (
    <section className="school-change" aria-label="Changed in ManageBac" data-removed={change.kind === "removed" || undefined}>
      <ul>
        {change.kind === "removed" ? (
          <li>
            <Icon name="trash" size={15} accent="var(--danger)" />
            <span>Removed from ManageBac</span>
          </li>
        ) : (
          change.fields.map((field) => (
            <li key={field.field} data-field={field.field}>
              <Icon name={FIELD[field.field].icon} size={15} label={FIELD[field.field].label} />
              {field.field === "due" ? (
                <Swap before={dueWords(field.before, field.after, timeZone)} after={dueWords(field.after, field.before, timeZone)} />
              ) : field.field === "title" ? (
                <Swap before={field.before} after={field.after} />
              ) : (
                <p className="school-change-text">
                  {condenseDiff(diffWords(field.before ?? "", field.after ?? "")).map((part, index) =>
                    part.kind === "same" ? <span key={index}>{part.text}</span> : part.kind === "added" ? <ins key={index}>{part.text}</ins> : <del key={index}>{part.text}</del>,
                  )}
                </p>
              )}
            </li>
          ))
        )}
      </ul>
      <IconButton
        icon="close"
        size="compact"
        label="Close"
        onClick={() => {
          setClosed(change.at);
          void dismiss([change.projectionId]);
        }}
      />
    </section>
  );
}

/** On the Calendar: one slip for each task that changed, opening it. */
export function CalendarSchoolChanges({ timeZone, onOpen }: { timeZone: string; onOpen: (artifactId: string) => void }) {
  const { isAuthenticated } = useConvexAuth();
  const rows = useQuery(api.school.changes, isAuthenticated ? {} : "skip");
  const dismiss = useDismiss();
  const [closed, setClosed] = useState<ReadonlyMap<string, number>>(new Map());
  const [opened] = useState(() => Date.now());
  const shown = (rows ?? []).filter((row) => row.change.at > (closed.get(row.projectionId) ?? 0) && opened - row.change.at <= SCHOOL_CHANGE_SHOWN_MS);
  if (!shown.length) return null;
  const close = (list: typeof shown) => {
    setClosed((current) => new Map([...current, ...list.map((row) => [row.projectionId, row.change.at] as const)]));
    void dismiss(list.map((row) => row.projectionId));
  };
  return (
    <section className="school-changes" aria-label="Changed in ManageBac">
      <ul>
        {shown.map((row) => (
          <li key={row.projectionId} className="school-change-slip" data-removed={row.change.kind === "removed" || undefined}>
            <button type="button" onClick={() => onOpen(row.artifactId)}>
              <span className="school-change-title">{row.title}</span>
              {row.change.kind === "removed" ? (
                <span className="school-change-gone">Removed</span>
              ) : (
                row.change.fields.map((field) =>
                  field.field === "due" ? (
                    <Swap key="due" before={dueWords(field.before, field.after, timeZone)} after={dueWords(field.after, field.before, timeZone)} />
                  ) : field.field === "title" ? (
                    <span key="title" className="school-change-was">
                      <del>{field.before}</del>
                    </span>
                  ) : (
                    <span key="description" className="school-change-size" aria-label={`Description: ${field.added} words added, ${field.removed} removed`}>
                      {field.added ? <ins>+{field.added}</ins> : null}
                      {field.removed ? <del>−{field.removed}</del> : null}
                    </span>
                  ),
                )
              )}
            </button>
            <IconButton icon="close" size="compact" label={`Close ${row.title}`} onClick={() => close([row])} />
          </li>
        ))}
      </ul>
      {shown.length > 2 ? (
        <button type="button" className="today-link shrink-0" onClick={() => close(shown)}>
          Close all
        </button>
      ) : null}
    </section>
  );
}
