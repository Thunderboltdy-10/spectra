"use client";

import Link from "next/link";
import { Icon } from "@/components/icons";
import { ChevronRight } from "@/components/icons/glyph-icons";
import { cn } from "@/lib/utils";
import { schoolTaskHref, useOpenSchoolTask } from "../school/open-school-task";
import { inkStyle, useClassBook } from "../school/use-class-book";
import type { SchoolTask } from "../school/school-model";
import { dueWords } from "../work/continue-card";
import { continueWork } from "../work-units/open-work";
import { cardLine, type WorkUnitRead } from "../work-units/work-unit-model";
import { relativeTime } from "./node-identity";
import { ROW_HEIGHT } from "./organizer-row";
import { useShelfFold } from "./shelf-fold";
import type { ListEntry } from "./list-sections";

/** A section's heading in the list: folds what is under it, here and on Cards. */
export function ListHeading({ entry, top }: { entry: Extract<ListEntry, { kind: "heading" }>; top: number }) {
  const [, toggle] = useShelfFold(entry.foldKey);
  return (
    <div role="row" className="list-heading" style={{ top, height: ROW_HEIGHT }}>
      <div role="gridcell" className="min-w-0">
        <button type="button" aria-expanded={!entry.folded} onClick={toggle}>
          <span>{entry.label}</span>
          <span className="list-heading-count">{entry.count}</span>
          <ChevronRight aria-hidden className="list-heading-mark" />
        </button>
      </div>
    </div>
  );
}

const rowClass = "list-extra absolute inset-x-0 flex items-center gap-2.5 rounded-chip pl-2 pr-1.5 text-left text-body text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]";

/** A work among the rows: its name, what comes next, and its day. Pressing it opens the work. */
export function WorkRow({ unit, top, now, picking }: { unit: WorkUnitRead; top: number; now: number; picking: boolean }) {
  const id = String(unit.workUnitId);
  const done = unit.status === "completed";
  const due = unit.dueDay && !done ? dueWords(unit.dueDay, unit.dueTime) : null;
  const line = cardLine(unit);
  return (
    <div role="row" className="contents">
      <button
        type="button"
        role="gridcell"
        className={rowClass}
        style={{ top, height: ROW_HEIGHT }}
        data-work-unit-drop={id}
        data-work-unit-name={unit.title}
        onClick={() => continueWork(id, "overview")}
      >
        <Lead icon="work" picking={picking} />
        <span className="min-w-0 flex-1 truncate">
          {unit.title}
          {line.next ? <span className="ml-2.5 text-caption text-[var(--text-tertiary)]">Next: {line.next}</span> : null}
        </span>
        {due ? <span className={cn("shrink-0 text-caption", due.soon ? "text-[var(--warning)]" : "text-[var(--text-secondary)]")}>{due.short}</span> : null}
        <Tail type="Work" when={relativeTime(unit.updatedAt, now)} />
      </button>
    </div>
  );
}

/** A task ahead among the rows: its class first, its day at the end. */
export function TaskRow({ task, top, picking }: { task: SchoolTask; top: number; picking: boolean }) {
  const book = useClassBook();
  const { onTaskClick } = useOpenSchoolTask();
  const identity = book.of(task.providerClassId, task.className);
  const at = task.dueAt === null ? null : new Date(task.dueAt);
  return (
    <div role="row" className="contents">
      <Link
        role="gridcell"
        prefetch={false}
        href={schoolTaskHref(task.recordId)}
        onClick={onTaskClick(task.recordId)}
        className={rowClass}
        style={{ top, height: ROW_HEIGHT, ...inkStyle(identity) }}
      >
        <Lead icon="task" picking={picking} />
        <span className="min-w-0 flex-1 truncate">
          {task.title}
          <span className="ml-2.5 text-caption text-[var(--text-tertiary)]">{identity?.name ?? task.className}</span>
        </span>
        <Tail type="Task" when={at ? at.toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""} />
      </Link>
    </div>
  );
}

function Lead({ icon, picking }: { icon: "work" | "task"; picking: boolean }) {
  return (
    <>
      {picking ? <span aria-hidden className="size-4 shrink-0" /> : null}
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center text-[var(--class-ink,var(--brand-primary))]">
        <Icon name={icon} size={20} />
      </span>
    </>
  );
}

/** The last columns, the same widths as a row's (organizer-row.tsx). */
function Tail({ type, when }: { type: string; when: string }) {
  return (
    <>
      <span className="hidden w-[104px] shrink-0 truncate text-caption text-[var(--text-secondary)] @xl/rows:block">{type}</span>
      <span className="hidden w-[76px] shrink-0 text-right text-caption text-[var(--text-tertiary)] tabular-nums @lg/rows:block">{when}</span>
      <span className="w-[52px] shrink-0" />
    </>
  );
}
