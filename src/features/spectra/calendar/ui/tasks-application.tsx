"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from "react";
import { useMutation } from "convex/react";
import { Icon, type IconName } from "@/components/icons";
import type { BarCommand } from "@/components/ui/adaptive-bar";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { PageHeader } from "@/components/ui/page-header";
import { toast } from "@/components/ui/toast";
import { objectAttrs } from "@/components/ui/spectra-targets";
import { api } from "../../../../../convex/_generated/api";
import { readQuickTask } from "../../../../../shared/task-text";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import { requestSpectra } from "../../data/request";
import { life } from "../../life/life";
import { STATUS_COLOURS } from "../../life/prism";
import { useDeadlineClasses } from "../../school/use-deadline-classes";
import { useOpenSchoolTask } from "../../school/open-school-task";
import { useClassBook } from "../../school/use-class-book";
import { layerInk, useCalendarLayers } from "../data/use-calendar-layers";
import { dueLabel, groupTasks, plainNotes, type TaskRow } from "../domain/tasks";
import { spectraBus } from "../../events";
import { TaskLinks } from "../../components/task/task-links";
import { CalendarTabs } from "./calendar-frame";
import { MakePlanButton, OwnNotes, OwnTitle, richNotes } from "./own-item-fields";
import { useCalendarPicks, aboutTasks } from "./calendar-filter";
import { FilterRow, LayerGroup } from "./calendar-sidebar";
import { useSpectraRouter } from "../../hooks/use-spectra-router";
import { workspaceInk } from "../../organization/node-identity";
import { workTypeMeta } from "../../artifacts/presentation";
import { MEMBER_STATE_WORDS, type MemberState } from "../../sharing/sharing-words";

/*
 * Tasks (docs/workspace/04, "Tasks"): everything to do in one list, grouped by
 * when it is due. Quick add reads the date out of what is typed. The left
 * column narrows the list to one source, class or list, the same place the
 * Calendar keeps its calendars.
 */


type Shown = TaskRow & {
  ink: string;
  /** The class or list it belongs to, in words. */
  place?: string;
  classKey?: string;
  mark?: IconName;
  recordId?: string;
  /** A task the person added, written in place. */
  editable?: boolean;
  links?: string[];
  /** A task made before tasks were rows: it opens as its task work. */
  workId?: string;
  /** An assignment (11): where the person stands, and their copy once they have one. */
  assignment?: { state: MemberState; copyArtifactId?: string };
};

const LEAVE_MS = 900;
const ARRIVE_MS = 1_400;
/** Older tasks render a page at a time: a long backlog stays quick to open. */
const OLD_PAGE = 200;

async function calendarPost(body: Record<string, unknown>) {
  const response = await requestSpectra("/api/spectra/calendar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message ?? "That didn't save. Try again.");
  return payload.data as Record<string, unknown> | undefined;
}

export function TasksApplication() {
  const own = useQuery(api.calendar.taskList, useAuthedArgs({}, "account"));
  const outside = useQuery(api.calendarLayers.tasks, useAuthedArgs({}, "account"));
  const assignments = useQuery(api.assignments.mine, useAuthedArgs({}, "account"));
  const router = useSpectraRouter();
  const layers = useCalendarLayers();
  const classOf = useDeadlineClasses();
  const book = useClassBook();
  const school = useOpenSchoolTask();
  const setOutsideDone = useMutation(api.calendarLayers.setTaskDone);
  // The same filter as the Calendar's side (calendar-filter.ts): a pick there is a pick here.
  const { picked, pick, drop } = useCalendarPicks();
  const [opened, setOpened] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [arrived, setArrived] = useState<string | null>(null);
  const [showOld, setShowOld] = useState(false);
  const [oldShown, setOldShown] = useState(OLD_PAGE);
  const [showDone, setShowDone] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const addInput = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [called, setCalled] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const lists = new Map((layers.state?.layers ?? []).filter((layer) => layer.kind === "tasks").map((layer) => [String(layer.id), layer]));
  const rows: Shown[] = [];
  for (const task of own ?? []) {
    const fromSchool = task.source?.provider === "managebac";
    const identity = fromSchool ? ((task.classId ? book.of(task.classId, null) : null) ?? classOf(task.title, task.dueAt)?.identity ?? null) : null;
    rows.push({
      key: `item:${task.id}`,
      id: String(task.id),
      source: fromSchool ? "school" : "spectra",
      title: task.title,
      notes: task.notes,
      dueAt: task.dueAt,
      allDay: task.dueAllDay ?? task.allDay,
      done: task.status === "completed",
      doneAt: task.completedAt,
      revision: task.revision,
      createdAt: task.createdAt,
      ink: identity?.ink ?? (fromSchool ? "var(--accent-mint)" : "var(--brand-primary)"),
      ...(identity ? { place: identity.name, classKey: identity.name } : {}),
      ...(!fromSchool && task.planArtifactId ? { workId: String(task.planArtifactId) } : {}),
      ...(!fromSchool && !task.planArtifactId && !task.sourceLocked ? { editable: true, links: task.linkedWorkIds.map(String) } : {}),
      ...(fromSchool
        ? {
            mark: "school" as IconName,
            recordId: task.source?.recordId && !task.schoolGone ? String(task.source.recordId) : undefined,
            schoolSettled: Boolean(task.schoolGone || task.schoolPast),
          }
        : {}),
    });
  }
  for (const task of outside ?? []) {
    const list = lists.get(String(task.layerId));
    rows.push({
      key: `outside:${task.id}`,
      id: String(task.id),
      source: "outside",
      title: task.title,
      notes: task.description,
      dueAt: task.dueAt,
      allDay: true,
      done: task.doneAt !== undefined,
      doneAt: task.doneAt,
      layerId: String(task.layerId),
      url: task.webUrl,
      ink: layerInk(list?.colour ?? list?.connection?.colour),
      place: list?.name,
      mark: list?.source === "microsoft" ? "outlook" : "google",
    });
  }

  // Assignments are tasks with an artifact attached; handing in is what marks them done.
  for (const assignment of assignments ?? []) {
    const handed = assignment.state === "handed_in" || assignment.state === "returned";
    rows.push({
      key: `assignment:${assignment.assignmentId}`,
      id: String(assignment.assignmentId),
      source: "assignment",
      title: assignment.title,
      notes: assignment.instructions,
      dueAt: assignment.dueAt,
      allDay: false,
      done: handed,
      doneAt: assignment.handedInAt,
      ink: workspaceInk(assignment.place.color),
      place: assignment.place.title,
      mark: workTypeMeta[assignment.blueprintKey as keyof typeof workTypeMeta]?.glyph,
      assignment: { state: assignment.state, copyArtifactId: assignment.copyArtifactId ? String(assignment.copyArtifactId) : undefined },
    });
  }

  const fits = (filter: string, row: Shown) =>
    (filter === "spectra" && row.source === "spectra") ||
    ((filter === "school" || filter === "deadlines") && row.source === "school") ||
    (filter.startsWith("class:") && row.classKey === filter.slice(6)) ||
    (filter.startsWith("layer:") && row.layerId === filter.slice(6)) ||
    (filter.startsWith("account:") && row.layerId !== undefined && String(lists.get(String(row.layerId))?.connection?.id ?? "") === filter.slice(8));
  // Only the picks about tasks filter here; Events or Lessons picked on the Calendar leave every task showing.
  const taskPicks = [...picked].filter((id) => aboutTasks(id, new Set(lists.keys())));
  const matches = (row: Shown) => !taskPicks.length || taskPicks.some((filter) => fits(filter, row));
  const on = (id: string) => picked.has(id);
  const shows = (...ids: string[]) => !taskPicks.length || ids.some((id) => picked.has(id));
  // A task just ticked stays where it was while it leaves.
  const visible = rows.filter(matches).map((row) => (leaving.has(row.key) ? { ...row, done: false } : row));
  const { sections, old, done } = groupTasks(visible, now);
  const loading = own === undefined || outside === undefined;
  const openCount = (test: (row: Shown) => boolean) => rows.filter((row) => !row.done && test(row)).length;

  async function toggle(row: Shown, from: HTMLElement) {
    const marking = !row.done;
    if (marking) {
      const box = from.getBoundingClientRect();
      life.pulse(box.left + box.width / 2, box.top + box.height / 2, 0.45, STATUS_COLOURS.done);
      setLeaving((current) => new Set(current).add(row.key));
      window.setTimeout(
        () =>
          setLeaving((current) => {
            const next = new Set(current);
            next.delete(row.key);
            return next;
          }),
        LEAVE_MS,
      );
    } else {
      setArrived(row.key);
      window.setTimeout(() => setArrived((current) => (current === row.key ? null : current)), ARRIVE_MS);
    }
    try {
      if (row.source === "outside") await setOutsideDone({ itemId: row.id as never, done: marking });
      else
        await calendarPost({
          action: "completeWorkBlock",
          itemId: row.id,
          expectedRevision: row.revision,
          ...(marking ? {} : { done: false }),
        });
    } catch (error) {
      setLeaving((current) => {
        const next = new Set(current);
        next.delete(row.key);
        return next;
      });
      toast.error(error instanceof Error ? error.message.replace(/^[A-Z_]+: /, "") : "That didn't save. Try again.");
    }
  }

  async function remove(row: Shown) {
    try {
      await calendarPost({ action: "removePersonalItem", itemId: row.id });
      setOpened(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message.replace(/^[A-Z_]+: /, "") : "That didn't delete. Try again.");
    }
  }

  async function edit(row: Shown, fields: Record<string, unknown>) {
    try {
      await calendarPost({ action: "editPersonalItem", itemId: row.id, ...fields });
    } catch (error) {
      toast.error(error instanceof Error ? error.message.replace(/^[A-Z_]+: /, "") : "That didn't save. Try again.");
      throw error;
    }
  }

  async function makePlan(row: Shown) {
    try {
      const made = (await calendarPost({ action: "makePlanFor", itemId: row.id })) as { artifactId?: string } | undefined;
      if (made?.artifactId) void spectraBus.command("work.open", { workId: made.artifactId, surface: "panel" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message.replace(/^[A-Z_]+: /, "") : "The plan wasn't made. Try again.");
    }
  }

  const rowProps = {
    now,
    opened,
    arrived,
    leaving,
    onOpen: setOpened,
    onToggle: toggle,
    onRemove: remove,
    onOpenSchool: school.open,
    onEdit: edit,
    onPlan: makePlan,
    // An assignment opens the person's copy, with Hand in in its header; before that, the assignment.
    onOpenAssignment: (row: Shown) =>
      router.push(row.assignment?.copyArtifactId ? `/library/${row.assignment.copyArtifactId}` : `/assignments/${row.id}`),
  };

  const classes = new Map<string, { ink: string; count: number }>();
  for (const row of rows) {
    if (row.source !== "school" || row.done || !row.classKey) continue;
    const entry = classes.get(row.classKey) ?? { ink: row.ink, count: 0 };
    entry.count += 1;
    classes.set(row.classKey, entry);
  }
  const accounts = new Map<
    string,
    {
      name: string;
      mark: IconName;
      lists: Array<{ id: string; name: string; ink: string }>;
    }
  >();
  for (const layer of lists.values()) {
    if (!layer.connection) continue;
    const key = String(layer.connection.id);
    const group = accounts.get(key) ?? {
      name: layer.connection.nickname,
      mark: (layer.source === "microsoft" ? "outlook" : "google") as IconName,
      lists: [],
    };
    group.lists.push({
      id: String(layer.id),
      name: layer.name,
      ink: layerInk(layer.colour ?? layer.connection.colour),
    });
    accounts.set(key, group);
  }
  const hasSchool = rows.some((row) => row.source === "school");
  // The same Add, in the same place, as on the Calendar: here it brings the add line forward.
  const commands: BarCommand[] = [
    {
      id: "add",
      command: "calendar.add_task",
      icon: "add",
      label: "Add",
      pinned: true,
      onSelect: () => {
        addInput.current?.focus();
        setCalled((value) => value + 1);
      },
    },
  ];

  return (
    <div className="spectra-wave-y relative flex h-full min-h-0 overflow-hidden text-[var(--text-primary)]">
      <div className="cal-page flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-spectra-app-surface="true">
        <div className="cal-head page-title-lane">
          <PageHeader title="Calendar" commands={commands} barLabel="Task commands" />
          <CalendarTabs current="calendar.tasks" />
        </div>
        <div ref={bodyRef} className="cal-body" data-side="open" data-settled>
          <div className="cal-side-shell tasks-side-shell" data-spectra-section="lists">
            <PanelResizer target={bodyRef} variable="--cal-side-open" storageKey="spectra.calendar.sideWidth" min={220} max={380} initial={252} label="Resize lists" />
            <nav className="cal-side tasks-side" aria-label="Task lists">
              <ul className="cal-layers">
                <FilterRow id="all" name="All tasks" icon="checklist" count={openCount(() => true)} on={!taskPicks.length} shown onFilter={pick} />
              </ul>
              <LayerGroup title="Spectra" ink="var(--brand-primary)">
                <FilterRow id="spectra" name="Your tasks" ink="var(--brand-primary)" count={openCount((row) => row.source === "spectra")} on={on("spectra")} shown={shows("spectra")} onFilter={pick} />
              </LayerGroup>
              {hasSchool ? (
                <LayerGroup title="School" ink="var(--accent-mint)">
                  <FilterRow id="school" name="All" ink="var(--accent-mint)" count={openCount((row) => row.source === "school")} on={on("school")} shown={shows("school", "deadlines")} onFilter={pick} />
                  {[...classes.entries()]
                    .sort((a, b) => a[0].localeCompare(b[0]))
                    .map(([name, entry]) => (
                      <FilterRow key={name} id={`class:${name}`} name={name} ink={entry.ink} count={entry.count} on={on(`class:${name}`)} shown={shows(`class:${name}`, "school", "deadlines")} onFilter={pick} />
                    ))}
                </LayerGroup>
              ) : null}
              {[...accounts.entries()].map(([id, group]) => (
                <LayerGroup key={id} title={group.name} ink="var(--text-tertiary)" mark={group.mark}>
                  {group.lists.length > 1 ? (
                    <FilterRow
                      id={`account:${id}`}
                      name="All"
                      ink="var(--text-tertiary)"
                      count={openCount((row) => group.lists.some((list) => list.id === row.layerId))}
                      on={on(`account:${id}`)}
                      shown={shows(`account:${id}`)}
                      onFilter={pick}
                    />
                  ) : null}
                  {group.lists.map((list) => (
                    <FilterRow
                      key={list.id}
                      id={`layer:${list.id}`}
                      name={list.name}
                      ink={list.ink}
                      count={openCount((row) => row.layerId === list.id)}
                      on={on(`layer:${list.id}`)}
                      shown={shows(`layer:${list.id}`, `account:${id}`)}
                      onFilter={pick}
                    />
                  ))}
                </LayerGroup>
              ))}
              {accounts.size ? null : (
                <Link href="/connections" className="tasks-side-connect">
                  <Icon name="add" size={14} />
                  Bring in Google Tasks or To Do
                </Link>
              )}
            </nav>
          </div>

          <section className="cal-sheet tasks-sheet" data-spectra-section="list">
            <QuickAdd
              input={addInput}
              called={called}
              onAdded={(id) => {
                // The new task is Spectra's own: a filter that would hide it lets go.
                if (taskPicks.length && !taskPicks.includes("spectra")) drop(taskPicks);
                setArrived(`item:${id}`);
                window.setTimeout(() => setArrived((current) => (current === `item:${id}` ? null : current)), ARRIVE_MS);
              }}
            />
            <div className="tasks-scroll">
              {loading ? (
                <TasksGhost />
              ) : !sections.length && !old.length ? (
                <div className="tasks-empty">
                  <span className="tasks-empty-mark" aria-hidden>
                    <Icon name="check" size={26} />
                  </span>
                  <p>Nothing to do</p>
                  <span>
                    {!taskPicks.length
                      ? "Add a task above. School tasks and your lists show up here on their own."
                      : "Nothing left here. Pick another list to see the rest."}
                  </span>
                </div>
              ) : (
                sections.map((section) => (
                  <section key={section.id} className="tasks-group" data-group={section.id}>
                    <header className="tasks-group-head">
                      <h2>{section.name}</h2>
                      <span className="tasks-group-count">{section.rows.length}</span>
                    </header>
                    <ul className="tasks-rows">
                      {section.rows.map((row, index) => (
                        <TaskLine key={row.key} row={row as Shown} index={index} {...rowProps} />
                      ))}
                    </ul>
                  </section>
                ))
              )}

              {!loading && old.length ? (
                <section className="tasks-group tasks-fold" data-group="old">
                  <button type="button" className="tasks-fold-head" aria-expanded={showOld} onClick={() => setShowOld((value) => !value)}>
                    <Icon name="chevronRight" size={14} className="tasks-fold-caret" />
                    <span>Older</span>
                    <span className="tasks-group-count">{old.length}</span>
                  </button>
                  {showOld ? (
                    <>
                      <ul className="tasks-rows">
                        {old.slice(0, oldShown).map((row, index) => (
                          <TaskLine key={row.key} row={row as Shown} index={index} {...rowProps} />
                        ))}
                      </ul>
                      {old.length > oldShown ? (
                        <button type="button" className="tasks-fold-more" onClick={() => setOldShown((count) => count + OLD_PAGE)}>
                          Show {Math.min(OLD_PAGE, old.length - oldShown)} more of {old.length - oldShown}
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </section>
              ) : null}

              {!loading && done.length ? (
                <section className="tasks-group tasks-fold" data-group="done">
                  <button type="button" className="tasks-fold-head" aria-expanded={showDone} onClick={() => setShowDone((value) => !value)}>
                    <Icon name="chevronRight" size={14} className="tasks-fold-caret" />
                    <span>Recently done</span>
                    <span key={done.length} className="tasks-group-count is-bump">
                      {done.length}
                    </span>
                  </button>
                  {showDone ? (
                    <ul className="tasks-rows">
                      {done.map((row, index) => (
                        <TaskLine key={row.key} row={row as Shown} index={index} {...rowProps} />
                      ))}
                    </ul>
                  ) : null}
                </section>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function QuickAdd({ input, called, onAdded }: { input: RefObject<HTMLInputElement | null>; called: number; onAdded: (id: string) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const read = readQuickTask(text);
  const due = read.dueAt !== undefined ? dueLabel({ dueAt: read.dueAt, allDay: read.allDay }) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!read.title || busy) return;
    setBusy(true);
    try {
      const created = await calendarPost({
        action: "createPersonalItem",
        kind: "task",
        title: read.title,
        ...(read.dueAt !== undefined ? { startAt: read.dueAt, endAt: read.dueAt, allDay: read.allDay } : {}),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setText("");
      if (typeof created?.id === "string") onAdded(created.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message.replace(/^[A-Z_]+: /, "") : "That didn't save. Try again.");
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  }

  return (
    <form className="tasks-add" data-busy={busy || undefined} data-typed={text.trim() ? true : undefined} onSubmit={submit}>
      {called ? <span key={called} className="tasks-add-flash" aria-hidden /> : null}
      <span className="tasks-add-mark" aria-hidden>
        <Icon name="add" size={16} />
      </span>
      <input
        ref={input}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setText("");
        }}
        placeholder="Add a task, like “Bio essay Friday”"
        aria-label="Add a task"
        maxLength={300}
      />
      {due ? (
        <span key={due.text} className="tasks-add-due" title={read.matched ? `Read from “${read.matched.trim()}”` : undefined}>
          <Icon name="calendar" size={13} />
          {due.text}
        </span>
      ) : null}
      <button type="submit" className="tasks-add-go" disabled={!read.title || busy} aria-label="Add task">
        <Icon name="arrowUp" size={15} />
      </button>
    </form>
  );
}

function TaskLine({
  row,
  index,
  now,
  opened,
  arrived,
  leaving,
  onOpen,
  onToggle,
  onRemove,
  onOpenSchool,
  onEdit,
  onPlan,
  onOpenAssignment,
}: {
  row: Shown;
  index: number;
  now: number;
  opened: string | null;
  arrived: string | null;
  leaving: ReadonlySet<string>;
  onOpen: (key: string | null) => void;
  onToggle: (row: Shown, from: HTMLElement) => void;
  onRemove: (row: Shown) => void;
  onOpenSchool: (recordId: string) => void;
  onEdit: (row: Shown, fields: Record<string, unknown>) => Promise<void>;
  onPlan: (row: Shown) => Promise<void>;
  onOpenAssignment: (row: Shown) => void;
}) {
  const isOpen = opened === row.key;
  const writing = isOpen && row.editable;
  const line = useRef<HTMLLIElement>(null);
  // An open task of one's own closes when the page is pressed anywhere else.
  useEffect(() => {
    if (!writing) return;
    const away = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target || line.current?.contains(target) || target.closest("[role=dialog],[role=listbox],[data-radix-popper-content-wrapper]")) return;
      onOpen(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [writing, onOpen]);
  const isLeaving = leaving.has(row.key);
  const done = row.done || isLeaving;
  const due = row.done ? null : dueLabel(row, now);
  const notes = isOpen ? plainNotes(row.notes) : "";
  return (
    <li
      ref={line}
      className="tasks-row"
      data-done={done || undefined}
      data-leaving={isLeaving || undefined}
      data-arrived={arrived === row.key || undefined}
      data-open={isOpen || undefined}
      style={
        {
          "--task-ink": row.ink,
          "--row-index": Math.min(index, 12),
        } as CSSProperties
      }
      {...objectAttrs("task", row.id)}
    >
      <div className="tasks-row-inner">
        <div className="tasks-row-line">
          {row.assignment ? (
            // Handing it in is what marks it done, so its state shows where the tick would be.
            <span className="tasks-check is-assignment" data-state={row.assignment.state} title={MEMBER_STATE_WORDS[row.assignment.state]}>
              <Icon name={done ? "check" : "task"} size={13} aria-label={MEMBER_STATE_WORDS[row.assignment.state]} />
            </span>
          ) : (
          <button
            type="button"
            role="checkbox"
            aria-checked={done}
            aria-label={done ? `Mark “${row.title}” as not done` : `Mark “${row.title}” as done`}
            className="tasks-check"
            onClick={(event) => onToggle(row, event.currentTarget)}
          >
            <Icon name="check" size={13} />
          </button>
          )}
          {writing ? (
            <div className="tasks-row-main is-writing" onKeyDown={(event) => event.key === "Escape" && onOpen(null)}>
              <OwnTitle value={row.title} done={done} className="tasks-row-title-field" onSave={(title) => onEdit(row, { title })} />
            </div>
          ) : (
            <button type="button" className="tasks-row-main" aria-expanded={isOpen} onClick={() => onOpen(isOpen ? null : row.key)}>
              <span className="tasks-row-title">{row.title}</span>
              {row.place ? (
                <span className="tasks-row-place">
                  <i aria-hidden />
                  {row.place}
                </span>
              ) : null}
            </button>
          )}
          {due ? (
            <span className="tasks-due" data-late={due.late || undefined}>
              {due.text}
            </span>
          ) : null}
          {/* Every row keeps the mark's place, so due dates line up. */}
          <span className="tasks-row-mark">
            {row.mark ? <Icon name={row.mark} size={14} aria-label={row.source === "school" ? "From school" : row.source === "assignment" ? "An assignment" : "From your list"} /> : null}
          </span>
        </div>
        {isOpen ? (
          <div className="tasks-detail">
            {writing && !richNotes(row.notes) ? (
              <OwnNotes value={row.notes ?? ""} className="tasks-notes-field" onSave={(value) => onEdit(row, { notes: value })} />
            ) : notes ? (
              <p className="tasks-notes">{notes}</p>
            ) : (
              <p className="tasks-notes is-empty">No notes</p>
            )}
            {writing ? (
              <div className="tasks-links">
                <TaskLinks ids={row.links ?? []} canEdit onChange={(ids) => void onEdit(row, { linkedArtifactIds: ids }).catch(() => {})} />
              </div>
            ) : null}
            <div className="tasks-detail-actions">
              {row.dueAt !== undefined ? (
                <Link href={`/calendar?at=${row.dueAt}`} className="tasks-action">
                  <Icon name="calendar" size={14} />
                  Show in Calendar
                </Link>
              ) : null}
              {row.assignment ? (
                <button type="button" className="tasks-action" data-life-launch onClick={() => onOpenAssignment(row)}>
                  <Icon name="openFull" size={14} />
                  {row.assignment.state === "not_started" ? "Start" : "Open your copy"}
                </button>
              ) : null}
              {row.assignment ? (
                <Link href={`/assignments/${row.id}`} className="tasks-action is-quiet">
                  <Icon name="task" size={14} />
                  The assignment
                </Link>
              ) : null}
              {row.source === "school" && row.recordId ? (
                <button type="button" className="tasks-action" onClick={() => onOpenSchool(row.recordId!)}>
                  <Icon name="school" size={14} />
                  Open task
                </button>
              ) : null}
              {row.source === "outside" && row.url ? (
                <a href={row.url} target="_blank" rel="noreferrer" className="tasks-action">
                  <Icon name="external" size={14} />
                  {row.mark === "outlook" ? "Open in To Do" : "Open in Google Tasks"}
                </a>
              ) : null}
              {row.workId ? (
                <button
                  type="button"
                  className="tasks-action"
                  data-life-launch
                  onClick={() => void spectraBus.command("work.open", { workId: row.workId!, surface: "panel" })}
                >
                  <Icon name="openSide" size={14} />
                  Open task
                </button>
              ) : null}
              {row.editable ? <MakePlanButton className="tasks-action" title={row.title} linked={row.links ?? []} onPlan={() => onPlan(row)} /> : null}
              {row.source === "spectra" ? (
                <button type="button" className="tasks-action is-quiet" onClick={() => onRemove(row)}>
                  <Icon name="trash" size={14} />
                  Delete
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function TasksGhost() {
  return (
    <div className="tasks-ghost" aria-hidden>
      {Array.from({ length: 6 }, (_, index) => (
        <span key={index} style={{ "--row-index": index } as CSSProperties} />
      ))}
    </div>
  );
}
