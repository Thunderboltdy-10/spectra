"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { Icon } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { presentNode } from "../artifacts/presentation";
import { spectraBus } from "../events";
import { openWorkInSide } from "../components/side-open";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { SchoolHtml, SchoolTaskFacts } from "./school-task-details";
import { daysFrom, sentenceOf, type SchoolTaskDetail } from "./school-model";
import { inkStyle, useClassBook } from "./use-class-book";

/*
 * A school task as one item (docs/workspace/04, "Tasks are items"). The
 * school decides its title, brief and day; the student's own are done, their
 * notes and the plan they make for it. It opens beside whatever page it was
 * pressed on (Home, the Library, School) and beside its block in the
 * Calendar, so nothing about a task is ever filed in the Library by itself.
 */

type TaskItem = SchoolTaskDetail & {
  done: boolean;
  notes: string;
  keepsOwn: boolean;
  linked: { id: string; title: string; typeKey: string; plan: boolean }[];
  planId: string | null;
};

const NOTES_SAVE_MS = 700;

/** "Due Friday 14 March, 23:59": the day in words, its time when it has one. */
function dueSentence(dueAt: number, now: number) {
  const at = new Date(dueAt);
  const days = daysFrom(dueAt, now);
  const day =
    days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday"
      : at.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
  const time = at.getHours() || at.getMinutes() ? `, ${at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : "";
  return `${dueAt < now ? "Was due" : "Due"} ${day}${time}`;
}

/** How far off it is, said short: "in 3 days", "2 days late". */
function distance(dueAt: number, now: number, done: boolean) {
  if (done) return null;
  const days = daysFrom(dueAt, now);
  if (dueAt < now) return days <= -1 ? `${-days} ${days === -1 ? "day" : "days"} late` : "Late";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return days < 14 ? `In ${days} days` : null;
}

/** The task itself: everything in the card but its frame. */
export function SchoolTaskBody({ recordId, onOpenWork }: { recordId: string; onOpenWork?: (workId: string) => void }) {
  const { isAuthenticated } = useConvexAuth();
  const task = useQuery(api.school.taskItem, isAuthenticated ? { recordId: recordId as Id<"externalRecords"> } : "skip") as TaskItem | null | undefined;
  const book = useClassBook();
  const router = useRouter();
  const setDone = useMutation(api.school.setTaskDone);
  const setNotes = useMutation(api.school.setTaskNotes);
  const makePlan = useMutation(api.school.makeTaskPlan);
  const [now] = useState(() => Date.now());
  const [doneHere, setDoneHere] = useState<boolean | null>(null);
  const [burst, setBurst] = useState(0);
  const [planning, setPlanning] = useState(false);
  const [freshPlan, setFreshPlan] = useState<string | null>(null);

  const open = useCallback(
    (workId: string) => {
      if (onOpenWork) onOpenWork(workId);
      else if (!openWorkInSide(workId)) router.push(`/library/${encodeURIComponent(workId)}`);
    },
    [onOpenWork, router],
  );

  if (task === undefined) return <TaskGhost />;
  if (task === null)
    return (
      <div className="school-task-gone">
        <Icon name="school" size={22} />
        <p>This task isn&apos;t in your School data any more. It may have been removed in ManageBac.</p>
      </div>
    );

  const identity = book.of(task.providerClassId, task.className);
  const done = doneHere ?? task.done;
  const late = !done && task.dueAt !== null && task.dueAt < now;
  const away = task.dueAt !== null ? distance(task.dueAt, now, done) : null;

  async function toggleDone() {
    const next = !done;
    setDoneHere(next);
    if (next) setBurst((count) => count + 1);
    try {
      await setDone({ recordId: recordId as Id<"externalRecords">, done: next });
    } catch (error) {
      setDoneHere(!next);
      toast.error(sentenceOf(error, "That didn't save. Try again."));
    }
  }

  async function plan() {
    if (task?.planId) return open(task.planId);
    setPlanning(true);
    try {
      const planId = await makePlan({ recordId: recordId as Id<"externalRecords"> });
      setFreshPlan(planId);
      open(planId);
    } catch (error) {
      toast.error(sentenceOf(error, "The plan couldn't be made. Try again."));
    } finally {
      setPlanning(false);
    }
  }

  return (
    <div
      className="task-sheet school-task"
      data-done={done ? "" : undefined}
      data-late={late ? "" : undefined}
      style={{ ...inkStyle(identity), ["--task-ink" as string]: late ? "var(--danger)" : identity?.ink ?? "var(--type-task)" }}
    >
      <p className="school-task-class">
        <span aria-hidden className="school-task-dot" />
        {identity?.name ?? task.className ?? "School"}
      </p>
      <div className="school-task-top">
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? "Mark as not done" : "Mark as done"}
          className="task-check school-task-check"
          onClick={() => void toggleDone()}
          disabled={!task.keepsOwn}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path className="school-task-tick" d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {burst ? <Burst key={burst} /> : null}
        </button>
        <h2 className="school-task-title">
          <span>{task.title}</span>
        </h2>
      </div>
      {task.dueAt !== null ? (
        <p className="school-task-when">
          <span>{dueSentence(task.dueAt, now)}</span>
          {away ? <span className="school-task-away" data-late={late ? "" : undefined}>{away}</span> : null}
          {done ? <span className="school-task-away" data-done="">Done</span> : null}
        </p>
      ) : null}

      {task.brief ? (
        <section className="task-brief school-task-brief" aria-label="What your teacher asked">
          <p className="task-brief-head">What your teacher asked</p>
          <SchoolHtml html={task.brief} portalOrigin={task.portalOrigin ?? null} />
        </section>
      ) : null}

      {task.keepsOwn ? <TaskNotes key={recordId} id={recordId} initial={task.notes} save={(notes) => setNotes({ recordId: recordId as Id<"externalRecords">, notes })} /> : null}

      <section className="school-task-work" aria-label="Your work for this task">
        <p className="school-task-label">Your work</p>
        <ul>
          {task.linked.map((work) => {
            const look = presentNode(work.typeKey, work.title);
            return (
              <li key={work.id} data-fresh={work.id === freshPlan ? "" : undefined}>
                <button type="button" className="school-task-work-row" onClick={() => open(work.id)}>
                  <span className="school-task-work-tile" style={{ color: look.color }}>
                    <Icon name={look.glyph} size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{work.title}</span>
                  <Icon name="openSide" size={14} className="school-task-work-go" />
                </button>
              </li>
            );
          })}
        </ul>
        {task.planId ? null : (
          <button type="button" className="school-task-plan" onClick={() => void plan()} disabled={planning} aria-busy={planning}>
            {planning ? <span aria-hidden className="find-add-spin" /> : <Icon name="checklist" size={16} />}
            {planning ? "Making your plan" : "Make a plan for this"}
          </button>
        )}
      </section>

      <SchoolTaskFacts task={task} withLink={false} />

      {task.provenanceUrl ? (
        <a className="school-task-source" href={task.provenanceUrl} target="_blank" rel="noreferrer">
          <Icon name="external" size={14} />
          Open in ManageBac
        </a>
      ) : null}
    </div>
  );
}

/** The student's own words on the task, saved as they pause. */
/** Notes that haven't reached the server yet, by task: closing the card doesn't lose them. */
const unsavedNotes = new Map<string, string>();

function TaskNotes({ id, initial, save }: { id: string; initial: string; save: (notes: string) => Promise<unknown> }) {
  const [value, setValue] = useState(() => unsavedNotes.get(id) ?? initial);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">(() => (unsavedNotes.has(id) ? "failed" : "idle"));
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(save);
  latest.current = save;
  const pending = useRef<string | null>(unsavedNotes.get(id) ?? null);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const notes = pending.current;
    if (notes === null) return;
    pending.current = null;
    setState("saving");
    latest
      .current(notes)
      .then(() => {
        if (unsavedNotes.get(id) === notes) unsavedNotes.delete(id);
        if (pending.current === null) setState("saved");
      })
      .catch((error) => {
        // The text stays, and is what Try again sends unless a newer one is waiting.
        pending.current ??= notes;
        setState("failed");
        toast.error(sentenceOf(error, "Your notes didn't save. Try again."));
      });
  }, [id]);
  useEffect(() => flush, [flush]);

  return (
    <label className="school-task-notes">
      <span className="school-task-label">
        Your notes
        <span className="school-task-saved" data-state={state} aria-live="polite">
          {state === "saving" ? "Saving" : state === "saved" ? "Saved" : state === "failed" ? "Not saved" : ""}
        </span>
        {state === "failed" ? (
          <button type="button" className="school-task-retry" onClick={flush}>
            Try again
          </button>
        ) : null}
      </span>
      <textarea
        value={value}
        rows={3}
        placeholder="Anything to remember for this"
        onChange={(event) => {
          setValue(event.target.value);
          pending.current = event.target.value;
          unsavedNotes.set(id, event.target.value);
          setState("idle");
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(flush, NOTES_SAVE_MS);
        }}
        onBlur={flush}
      />
    </label>
  );
}

/** A small ring of colour leaving the check when a task is done. */
function Burst() {
  return (
    <span aria-hidden className="school-task-burst">
      {Array.from({ length: 8 }, (_, index) => (
        <i key={index} style={{ ["--turn" as string]: `${index * 45}deg` }} />
      ))}
    </span>
  );
}

function TaskGhost() {
  return (
    <div data-life-ghost className="school-task-ghost" role="status" aria-label="Opening the task">
      <Skeleton bar className="h-3 w-24" />
      <Skeleton bar className="h-8 w-4/5" />
      <Skeleton bar className="h-4 w-1/2" />
      <Skeleton bar className="mt-3 h-20 w-full" />
    </div>
  );
}

/**
 * The card a task opens in, beside the page. One at a time: opening another
 * task swaps it in place. Escape or the close button puts it away; going to
 * another page does too.
 */
export function SchoolTaskCardHost() {
  const [recordId, setRecordId] = useState<string | null>(null);
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const cardRef = useRef<HTMLDivElement>(null);
  const shownOn = useRef(pathname);

  useEffect(() => spectraBus.handle("task.open", ({ recordId: next }) => {
    shownOn.current = window.location.pathname;
    setRecordId(next);
  }), []);
  useEffect(() => {
    if (pathname !== shownOn.current) setRecordId(null);
  }, [pathname]);
  useEffect(() => {
    if (!recordId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[role=dialog][data-state=open]:not(.school-task-card)")) setRecordId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recordId]);
  useEffect(() => {
    if (recordId) cardRef.current?.focus({ preventScroll: true });
  }, [recordId]);

  const motionProps = useMemo(
    () =>
      reduce
        ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
        : {
            initial: { opacity: 0, x: 28, scale: 0.98 },
            animate: { opacity: 1, x: 0, scale: 1, transition: { type: "spring" as const, stiffness: 420, damping: 34 } },
            exit: { opacity: 0, x: 20, transition: { duration: 0.14 } },
          },
    [reduce],
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence mode="wait">
      {recordId ? (
        <motion.div
          key={recordId}
          ref={cardRef}
          tabIndex={-1}
          role="dialog"
          aria-label="Task"
          className="school-task-card"
          {...motionProps}
        >
          <button type="button" className="school-task-close" aria-label="Close" onClick={() => setRecordId(null)}>
            <Icon name="close" size={16} />
          </button>
          <div className="school-task-scroll">
            <SchoolTaskBody recordId={recordId} />
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
