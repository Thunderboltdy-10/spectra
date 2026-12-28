"use client";

import { TASK_TYPE, useTypeHidden } from "./hidden-types";
import { FolderCards } from "./folder-cards";
import { useMemo, useState } from "react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { classIdentity, type ClassIdentity } from "../../../../shared/class-identity";
import { workspaceInk } from "./node-identity";
import { BY_DATE, placesInOrder, shelfSort, type ShelfOrder } from "./shelf-model";
import { useAuthedArgs } from "../data/use-authed-args";
import { startOfDay, type SchoolTask } from "../school/school-model";
import { inkStyle, type ClassBook } from "../school/use-class-book";
import { DueTask, TaskLink, type TaskOpen } from "./due-task";
import { schoolTaskHref, useOpenSchoolTask } from "../school/open-school-task";
import type { WorkPicking } from "./library-note";
import { ShelfNotes } from "./shelf-notes";
import { useSayShelfCount } from "./shelf-count";
import { useShelfGather } from "./shelf-gather";
import { SharedWorkGroups, useSharedWorks } from "./shared-works";
import { isPlaceNode, useShelfFolders, useTreeChildren, type TreeNode } from "./tree-client";
import { useLoadOnApproach } from "./use-load-on-approach";
import { ShelfSection, useShelfFold } from "./shelf-fold";
import { useSuggestionsAt } from "../proposals/suggestions";
import { PlaceWorks } from "../work-units/works-sections";
import { PlaceSharing } from "../sharing/place-sharing";

/*
 * A class's workspace as the class rather than a folder of rows (LIBRARY.md,
 * "A class"): the next few things to do, by their date, the work the student
 * made for the class, and the tasks already past, by month. The ManageBac
 * tasks are read from School, which knows their dates; pressing one opens the
 * planner work Spectra made for it. Each list shows a few and folds the rest,
 * so arriving at a class is a glance, not a term's worth of rows.
 */

/** How many tasks to do show before the rest fold away: the next few, not the term. */
const AHEAD_SHOWN = 3;
/** How many of the student's own works, and of their own tasks, show before the rest fold away. */
const WORK_SHOWN = 4;
/** How many months of past tasks show, and how many tasks of each, before the rest fold away. */
const MONTHS_SHOWN = 2;
const MONTH_TASKS_SHOWN = 4;

/** A past task: from School, or the planner work left from an older school year's task. */
type PastTask = Pick<SchoolTask, "title" | "dueAt"> & { recordId: string; planner?: TreeNode; school?: SchoolTask };
type Month = { key: string; label: string; tasks: PastTask[] };

function split(tasks: readonly SchoolTask[]) {
  // A current task stays ahead even once its day has gone: it is late, not done.
  const ahead = tasks.filter((task) => !task.past);
  const behind = tasks.filter((task) => task.past);
  ahead.sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
  return { ahead, behind };
}

/** Past tasks by month, newest first; a month from another year says its year. */
function pastMonths(tasks: readonly PastTask[], now: number) {
  const behind = [...tasks].sort((a, b) => (b.dueAt ?? 0) - (a.dueAt ?? 0));
  const months: Month[] = [];
  const thisYear = new Date(now).getFullYear();
  for (const task of behind) {
    const date = new Date(task.dueAt ?? 0);
    const key = task.dueAt === null ? "undated" : `${date.getFullYear()}-${date.getMonth()}`;
    let month = months.at(-1);
    if (month?.key !== key) {
      const label =
        task.dueAt === null
          ? "Without a date"
          : date.toLocaleDateString(undefined, { month: "long", ...(date.getFullYear() === thisYear ? {} : { year: "numeric" }) });
      month = { key, label, tasks: [] };
      months.push(month);
    }
    month.tasks.push(task);
  }
  return months;
}

/** A class's tasks from School, split into what is still to do and what is past by month. */
export function useClassTasks(providerClassId: string | null, _now: number) {
  const school = useQuery(api.school.tasks, useAuthedArgs(providerClassId ? { view: "all" as const, providerClassId } : "skip"));
  const split_ = useMemo(() => split(school?.tasks ?? []), [school]);
  return { loading: Boolean(providerClassId) && school === undefined, ...split_ };
}

export function ClassShelf({
  folderId,
  workspaceId,
  name,
  order = BY_DATE,
  identity,
  providerClassId,
  now,
  onOpen,
  onMenu,
  onCreate,
  picking,
}: {
  folderId: string;
  /** The class's workspace, whose linked workspaces (a teacher's) show their shared works here. */
  workspaceId?: string;
  name: string;
  order?: ShelfOrder;
  identity: ClassIdentity;
  providerClassId: string | null;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  onCreate?: () => void;
  picking?: WorkPicking;
}) {
  const tasksHidden = useTypeHidden("planner_task");
  const [allAhead, setAllAhead] = useState(false);
  const [allWork, setAllWork] = useState(false);
  const [allOwnTasks, setAllOwnTasks] = useState(false);
  const [allMonths, setAllMonths] = useState(false);
  const { loading, ahead, behind } = useClassTasks(providerClassId, now);
  // Read apart: a class's tasks outnumber its works, and would fill the page before any of them.
  const children = useTreeChildren(folderId, { ...shelfSort(order), pageSize: 60, withoutThreads: true, withoutType: [TASK_TYPE, "folder"] });
  // Folders in the class's own order, apart from the work, so a sync adding folders moves nothing already here.
  const shelfFolders = useShelfFolders(folderId);
  const taskNodes = useTreeChildren(folderId, { sortKey: "updated", direction: "desc", pageSize: 100, typeFilter: TASK_TYPE, enabled: !tasksHidden });
  const loadRest = useLoadOnApproach(children.status, children.loadMore);
  const shared = useSharedWorks(workspaceId);
  const gather = useShelfGather();
  const suggested = useSuggestionsAt(folderId, "folder", "tidy");

  const folders = placesInOrder([...shelfFolders.nodes, ...children.nodes.filter(isPlaceNode)], order);
  const work = children.nodes.filter((node) => !isPlaceNode(node));
  useSayShelfCount(folderId, children.isLoading || shelfFolders.isLoading ? undefined : folders.length + work.length + shared.reduce((sum, group) => sum + group.works.length, 0), children.status !== "Exhausted");
  const allTasks = useMemo(() => ahead.concat(behind), [ahead, behind]);
  const planners = taskNodes.nodes;
  const facts = usePlannerFacts(planners);
  // Tasks the student or Spectra added belong to the class too; those made for
  // a ManageBac task show in To do, or under Past tasks once School no longer
  // lists them (an older school year's), never as the student's own.
  const { ownTasks, olderSchool } = useMemo(() => {
    const school = new Set(allTasks.map((task) => task.title.trim()));
    const own: TreeNode[] = [];
    const older: PastTask[] = [];
    for (const node of planners) {
      if (school.has(node.name.trim())) continue;
      const fact = node.sourceId ? facts?.get(node.sourceId) : undefined;
      if (fact?.fromSchool) older.push({ recordId: `planner:${node.nodeId}`, title: node.name, dueAt: fact.dueAt, planner: node });
      else own.push(node);
    }
    return { ownTasks: sortOwnTasks(own, facts, now), olderSchool: older };
  }, [allTasks, facts, now, planners]);
  const months = useMemo(
    () => pastMonths([...behind.map((task): PastTask => ({ recordId: task.recordId, title: task.title, dueAt: task.dueAt, school: task })), ...olderSchool], now),
    [behind, now, olderSchool],
  );
  const shownOwnTasks = allOwnTasks ? ownTasks : ownTasks.slice(0, WORK_SHOWN);
  const shownWork = allWork ? work : work.slice(0, WORK_SHOWN);
  // Late tasks can be put out of sight, so To do shows what can still be done on time.
  const [hideLate, toggleHideLate] = useShelfFold("class:todo:hide-late");
  const today = startOfDay(now);
  const isLate = (task: SchoolTask) => task.dueAt !== null && task.dueAt < today;
  const late = ahead.filter(isLate).length;
  const todo = hideLate ? ahead.filter((task) => !isLate(task)) : ahead;
  const shownAhead = allAhead ? todo : todo.slice(0, AHEAD_SHOWN);
  // A school task is an item: its card opens beside the class (docs/workspace/04).
  const { onTaskClick } = useOpenSchoolTask();
  const open = (task: SchoolTask): TaskOpen => ({ href: schoolTaskHref(task.recordId), onClick: onTaskClick(task.recordId) });
  const shownMonths = allMonths ? months : months.slice(0, MONTHS_SHOWN);
  const pastCount = months.reduce((sum, month) => sum + month.tasks.length, 0);
  return (
    <div className="class-shelf" style={inkStyle(identity)}>
      <div className="class-shelf-columns">
        <div className="min-w-0">
          {tasksHidden ? null : (
          <ShelfSection
            foldKey="class:todo"
            id="class-due"
            level={3}
            title="To do"
            count={ahead.length}
            extra={
              late ? (
                <button type="button" className="shelf-chip" aria-pressed={hideLate} onClick={toggleHideLate}>
                  {hideLate ? `Show ${late} late` : "Hide late"}
                </button>
              ) : null
            }
          >
            {loading ? (
              <div aria-hidden className="class-due-ghost" />
            ) : !todo.length ? (
              <p className="class-shelf-quiet">
                {ahead.length
                  ? `Only late tasks here, ${late} of them, hidden for now.`
                  : providerClassId
                    ? "Nothing to do for this class. New tasks from ManageBac show here with their dates."
                    : "No tasks from School for this class yet."}
              </p>
            ) : (
              <ol className="class-due">
                {shownAhead.map((task) => (
                  <li key={task.recordId}>
                    <DueTask task={task} now={now} open={open(task)} />
                  </li>
                ))}
              </ol>
            )}
            {!loading && todo.length > AHEAD_SHOWN ? (
              <button type="button" className="today-link mt-3 inline-block" aria-expanded={allAhead} onClick={() => setAllAhead((more) => !more)}>
                {allAhead ? "Show fewer" : `Show all ${todo.length}`}
              </button>
            ) : null}
          </ShelfSection>
          )}

          <PlaceSharing workspaceId={workspaceId} />

          {ownTasks.length ? (
            <ShelfSection foldKey="class:own-tasks" id="class-own-tasks" level={3} title="Your tasks" count={ownTasks.length}>
              <ShelfNotes nodes={shownOwnTasks} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} whereOf={sharedMark} onGather={gather} />
              {ownTasks.length > WORK_SHOWN ? (
                <button type="button" className="today-link mt-3 inline-block" aria-expanded={allOwnTasks} onClick={() => setAllOwnTasks((open) => !open)}>
                  {allOwnTasks ? "Show fewer" : `Show all ${ownTasks.length}`}
                </button>
              ) : null}
            </ShelfSection>
          ) : null}
          <PlaceWorks level={3} artifactIds={new Set(work.flatMap((node) => node.sourceId ?? []))} />
          <ShelfSection foldKey="class:work" id="class-work" level={3} title="Your artifacts" count={work.length}>
            {work.length || folders.length || suggested.length ? (
              <>
                {folders.length || suggested.length ? (
                  <div className="mb-6">
                    <FolderCards folders={folders} suggested={suggested} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} onGather={gather} />
                  </div>
                ) : null}
                {/* Inside the class every card is the class's, so each keeps its kind's colour. */}
                <ShelfNotes nodes={shownWork} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} whereOf={sharedMark} onGather={gather} />
                {work.length > WORK_SHOWN ? (
                  <button type="button" className="today-link mt-3 inline-block" aria-expanded={allWork} onClick={() => setAllWork((open) => !open)}>
                    {allWork ? "Show fewer" : children.status === "Exhausted" ? `Show all ${work.length}` : "Show all"}
                  </button>
                ) : null}
                {allWork ? <div ref={loadRest} aria-hidden /> : null}
              </>
            ) : (
              <div className="class-shelf-empty">
                <p>Nothing made for {name} yet. Notes, essays and decks you keep here show up on this page.</p>
                {onCreate ? (
                  <button type="button" data-life-launch className="library-shelf-new" onClick={onCreate}>
                    Start a document
                  </button>
                ) : null}
              </div>
            )}
          </ShelfSection>

          <SharedWorkGroups groups={shared} place={name} workspaceId={workspaceId} now={now} onOpen={onOpen} picking={picking} />
        </div>

        {months.length && !tasksHidden ? (
          <aside aria-labelledby="class-past" className="library-shelf-side">
            <ShelfSection foldKey="class:past" id="class-past" level={3} title="Past tasks" count={pastCount}>
              {shownMonths.map((month) => (
                <div key={month.key} className="class-past-month">
                  <h4 className="class-past-label">{month.label}</h4>
                  <ul>
                    {(allMonths ? month.tasks : month.tasks.slice(0, MONTH_TASKS_SHOWN)).map((task) => (
                      <li key={task.recordId}>
                        <TaskLink
                          open={task.school ? open(task.school) : { onClick: () => task.planner && onOpen(task.planner) }}
                          className="class-past-task"
                        >
                          <span className="min-w-0 flex-1 truncate">{task.title}</span>
                          {task.dueAt !== null ? <span className="class-past-day">{new Date(task.dueAt).getDate()}</span> : null}
                        </TaskLink>
                      </li>
                    ))}
                  </ul>
                  {!allMonths && month.tasks.length > MONTH_TASKS_SHOWN ? (
                    <p className="class-past-more">and {month.tasks.length - MONTH_TASKS_SHOWN} more</p>
                  ) : null}
                </div>
              ))}
              {months.length > MONTHS_SHOWN || months.some((month) => month.tasks.length > MONTH_TASKS_SHOWN) ? (
                <button type="button" className="today-link mt-3 inline-block" aria-expanded={allMonths} onClick={() => setAllMonths((more) => !more)}>
                  {allMonths ? "Show fewer" : `Show all ${pastCount}`}
                </button>
              ) : null}
            </ShelfSection>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

/** What each planner work is (due when, made for a school task, done), by its work id. */
function usePlannerFacts(planners: readonly TreeNode[]) {
  const artifactIds = useMemo(
    () => [...new Set(planners.flatMap((node) => (node.sourceId ? [node.sourceId] : [])))].sort().slice(0, 100),
    [planners],
  );
  const rows = useQuery(api.calendar.plannerFacts, useAuthedArgs(artifactIds.length ? { artifactIds } : "skip"));
  return useMemo(() => (rows ? new Map(rows.map((row) => [row.artifactId, row])) : undefined), [rows]);
}

/**
 * The student's own tasks by their dates, the year counted: what is still to
 * come first (soonest first), then those without a date, then done or past
 * ones, most recent first. Until the dates are known, the shelf's own order.
 */
function sortOwnTasks(
  nodes: TreeNode[],
  facts: ReturnType<typeof usePlannerFacts>,
  now: number,
) {
  if (!facts) return nodes;
  const today = startOfDay(now);
  const rank = (node: TreeNode) => {
    const fact = node.sourceId ? facts.get(node.sourceId) : undefined;
    if (!fact || fact.dueAt === null) return { group: fact?.done ? 2 : 1, at: 0 };
    if (fact.done || fact.dueAt < today) return { group: 2, at: -fact.dueAt };
    return { group: 0, at: fact.dueAt };
  };
  return [...nodes].sort((a, b) => {
    const left = rank(a);
    const right = rank(b);
    return left.group - right.group || left.at - right.at;
  });
}

/** Whether a folder is a class's workspace, for the organizer to choose the shelf. */
export const isClassWorkspace = (node: TreeNode | null | undefined) =>
  node?.kind === "workspace" && (node.workspace?.isClass ?? node.workspace?.starterKey === "managebac-class");

/**
 * The identity a class workspace is drawn in: School's, or one from its own
 * name when School does not list it, in the colour chosen for it if one was.
 */
export const classWorkspaceIdentity = (node: TreeNode, book: ClassBook) => {
  const listed = book.named(node.name);
  if (listed) return listed;
  const identity = classIdentity({ providerClassId: node.workspace?.workspaceId ?? node.nodeId, title: node.name });
  const own = node.workspace?.color;
  return own ? { ...identity, ink: workspaceInk(own) } : identity;
};

/** Your own work its workspace's people can see says so; private work, the default, says nothing. */
const sharedMark = (node: TreeNode) => (node.sharedWithWorkspace ? "Shared with the class" : undefined);
