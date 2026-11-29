"use client";

import { ConnectedSection, type ConnectedSource } from "./connected-section";
import { useTypeHidden } from "./hidden-types";
import { FolderIssueMark } from "../bridge/folder-issues";
import { ShelfSection } from "./shelf-fold";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import {
  classIdentity,
  type ClassIdentity,
} from "../../../../shared/class-identity";
import {
  inkStyle,
  useClassBook,
  type ClassBook,
} from "../school/use-class-book";
import { useAuthedArgs } from "../data/use-authed-args";
import { schoolTaskHref, useOpenSchoolTask } from "../school/open-school-task";
import { startOfDay } from "../school/school-model";
import { classWorkspaceIdentity, isClassWorkspace } from "./class-shelf";
import { DueTask } from "./due-task";
import { LibraryShelfSkeleton } from "./library-shelf-skeleton";
import { PlaceRow, type WorkPicking } from "./library-note";
import { relativeTime, workspaceInk } from "./node-identity";
import { groupByWhen } from "./shelf-model";
import { ShelfNotes, useShelfStacks } from "./shelf-stacks";
import { useShelfGather, useShelfMoveInto } from "./shelf-gather";
import { applyOrder, useDragReorder } from "@/components/ui/use-drag-reorder";
import { useSpectraPreferences } from "../settings/preference-store";
import { isPlaceNode, useTreeQuickView, useWorkspaceTallies, type TreeNode, nodeObjectAttrs } from "./tree-client";
import { useLoadOnApproach } from "./use-load-on-approach";
import { shelfSelectFor, useShelfSelection } from "./shelf-selection";

/*
 * The top of the Library as a shelf rather than a list (LIBRARY.md, "The
 * shelf"): every workspace as a book on the shelf, classes and the student's
 * own alike (a class is a workspace marked as one), the next few tasks from
 * every class, the work touched lately as cards showing what they hold, and
 * what is in no workspace. The work keeps coming as the reader scrolls,
 * newest first, by when it was touched. A class keeps the colour School
 * gives it, so it is the same thing wherever it shows, and a note wears the
 * colour of the place it lives in. A card or a loose thing let go on a
 * workspace (or a loose folder) moves into it. The plain list is one press
 * away, in the view switch, for anyone who wants every row.
 */

/** How many workspaces show before the rest fold away: three rows of books. */
const WORKSPACES_SHOWN = 9;
/** How many loose things at the top show before the rest fold away. */
const LOOSE_SHOWN = 4;
/** How many tasks lead the shelf: the next few, not the term. */
const COMING_UP_SHOWN = 3;

type Place = { node: TreeNode; identity: ClassIdentity; subject: boolean };

/** Every workspace: subject classes first in School's order, then the rest as the student last used them. */
function places(nodes: readonly TreeNode[], book: ClassBook) {
  const subjects: Place[] = [];
  const others: Place[] = [];
  for (const node of nodes) {
    if (node.kind !== "workspace" || node.workspace?.status === "archived")
      continue;
    const isClass = isClassWorkspace(node);
    const identity = isClass
      ? classWorkspaceIdentity(node, book)
      : {
          ...classIdentity({ providerClassId: node.nodeId, title: node.name }),
          ink: workspaceInk(node.workspace?.color),
        };
    const subject = isClass && identity.subject;
    (subject ? subjects : others).push({ node, identity, subject });
  }
  others.sort((a, b) => (b.node.activityAt ?? 0) - (a.node.activityAt ?? 0));
  return [...subjects, ...others];
}


/** What a workspace holds, as people count it; the threads in it aren't its artifacts. */
function tallyLine(tally: { artifacts: number; tasks?: number; threads: number } | undefined, childCount?: number) {
  if (!tally) return childCount === 0 ? "Empty" : "\u00a0";
  // A class's deadlines are not what it holds: they only speak for a place with nothing else in it.
  const tasks = tally.artifacts || tally.threads ? 0 : (tally.tasks ?? 0);
  if (!tally.artifacts && !tally.threads && !tasks) return childCount ? "Folders only" : "Empty";
  return [
    tally.artifacts ? `${tally.artifacts} artifact${tally.artifacts === 1 ? "" : "s"}` : null,
    tasks ? `${tasks} task${tasks === 1 ? "" : "s"}` : null,
    tally.threads ? `${tally.threads} thread${tally.threads === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(", ");
}

export function LibraryShelf({
  nodes,
  loading = false,
  now,
  onOpen,
  onMenu,
  onNewWorkspace,
  picking,
  onOpenSource,
}: {
  /** The top level of the Library, as the list would show it. */
  nodes: readonly TreeNode[];
  /** The top level is still on its way. */
  loading?: boolean;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  onNewWorkspace?: () => void;
  picking?: WorkPicking;
  /** Opens a connected computer or account in the Library. */
  onOpenSource?: (source: ConnectedSource) => void;
}) {
  const book = useClassBook();
  const shelfSelection = useShelfSelection();
  // A task coming up opens as its planner work beside the shelf.
  const { onTaskClick } = useOpenSchoolTask();
  const recent = useTreeQuickView("recent", ["work"]);
  const mark = useLoadOnApproach(recent.status, recent.loadMore);
  const comingUp = useComingUp(now);
  const tasksHidden = useTypeHidden("planner_task");
  const [allWorkspaces, setAllWorkspaces] = useState(false);
  const [allLoose, setAllLoose] = useState(false);
  const { preferences, update: updatePreferences } = useSpectraPreferences();
  const workspaces = applyOrder(places(nodes, book), (place) => place.node.nodeId, preferences.appearance.workspaceOrder);
  const tileOrder = useDragReorder({
    ids: workspaces.map((place) => place.node.nodeId),
    onReorder: (workspaceOrder) => updatePreferences("appearance", { workspaceOrder }),
    disabled: Boolean(picking),
    attribute: "data-workspace-tile",
  });
  const tallies = useWorkspaceTallies(
    workspaces.flatMap(({ node }) => (node.workspace?.workspaceId ? [node.workspace.workspaceId] : [])),
  );
  const placeOf = new Map(workspaces.map((place) => [place.node.nodeId, place]));
  const shownPlaces = (allWorkspaces ? tileOrder.order : tileOrder.order.slice(0, WORKSPACES_SHOWN)).flatMap((nodeId) => {
    const place = placeOf.get(nodeId);
    return place ? [place] : [];
  });
  const moveInto = useShelfMoveInto((placeId) => nodes.find((node) => node.nodeId === placeId)?.name);
  const beginDrag = useShelfGather(
    ({ nodeId, intoPlaceId }) => (intoPlaceId ? moveInto(nodeId, intoPlaceId) : undefined),
    !picking,
  );
  const loose = [
    ...nodes.filter((node) => node.kind !== "workspace" && isPlaceNode(node)),
    ...nodes.filter((node) => !isPlaceNode(node)),
  ];
  const shownLoose = allLoose ? loose : loose.slice(0, LOOSE_SHOWN);
  // Work with no other home is General's; beside the workspaces sit the folders kept at the top.
  const looseTitle = loose.every(isPlaceNode) ? "Folders" : "Folders and loose items";
  // ManageBac's tasks are touched by every sync, not by the student; they live on each class's page.
  const recentWork = recent.nodes.filter((node) => node.source?.blueprintKey !== "planner_task");
  const recentItems = useShelfStacks(recentWork);
  const recentGroups = groupByWhen(recentItems, (item) => item.node.activityAt, now);
  const inkOf = (node: TreeNode) => {
    const workspace = node.parentPath?.[0];
    if (!workspace) return null;
    return book.named(workspace) ?? workspaces.find((place) => place.node.name === workspace)?.identity ?? null;
  };

  const tile = ({ node, identity }: Place) => {
    const shelfPick = shelfSelectFor(shelfSelection, node);
    return (
    <button
      key={node.nodeId}
      type="button"
      {...tileOrder.itemProps(node.nodeId)}
      {...nodeObjectAttrs(node)}
      {...shelfPick.attrs}
      data-picked={shelfPick.selected || undefined}
      aria-pressed={shelfPick.selected || undefined}
      data-shelf-place={node.nodeId}
      data-life-launch
      onClick={(event) => shelfPick.click(event) || onOpen(node)}
      onContextMenu={(event) => onMenu(event, node)}
      title={identity.code ?? undefined}
      style={inkStyle(identity)}
      className="school-tile"
    >
      <span className="min-w-0 flex-1">
        <span className="school-tile-name">{node.name}</span>
      </span>
      <span className="school-tile-foot">
        <span>
          {tallyLine(node.workspace?.workspaceId ? tallies?.[node.workspace.workspaceId] : undefined, node.childCount)}
        </span>
        <span className="ml-auto shrink-0 whitespace-nowrap text-[var(--text-tertiary)]">
          {relativeTime(node.activityAt, now)}
        </span>
      </span>
    </button>
    );
  };

  if (loading || recent.status === "LoadingFirstPage") return <LibraryShelfSkeleton />;

  return (
    <div className="library-shelf">
      <div className="min-w-0">
        {workspaces.length || onNewWorkspace ? (
          <ShelfSection foldKey="library:workspaces" id="shelf-workspaces" title="Workspaces" count={workspaces.length}>
            <div ref={(node) => void (tileOrder.containerRef.current = node)} className="school-tiles">
              {shownPlaces.map((place) => tile(place))}
              {onNewWorkspace ? (
                <button
                  type="button"
                  data-life-launch
                  onClick={onNewWorkspace}
                  className="library-shelf-new library-shelf-new--book"
                >
                  New workspace
                </button>
              ) : null}
            </div>
            {workspaces.length > WORKSPACES_SHOWN ? (
              <button
                type="button"
                className="today-link mt-3 inline-block"
                aria-expanded={allWorkspaces}
                onClick={() => setAllWorkspaces((open) => !open)}
              >
                {allWorkspaces ? "Show fewer" : `Show all ${workspaces.length}`}
              </button>
            ) : null}
          </ShelfSection>
        ) : null}

        {comingUp.length && !tasksHidden ? (
          <ShelfSection foldKey="library:coming-up" id="shelf-coming-up" title="Coming up">
            <ol className="class-due">
              {comingUp.map((task) => {
                const identity = book.of(task.providerClassId, task.className);
                return (
                <li key={task.recordId} style={inkStyle(identity)}>
                  <DueTask
                    task={task}
                    now={now}
                    place={identity?.name ?? task.className}
                    open={{ href: schoolTaskHref(task.recordId), onClick: onTaskClick(task.recordId) }}
                  />
                </li>
                );
              })}
            </ol>
            <Link href="/school" className="today-link mt-3 inline-block">
              Every task in School
            </Link>
          </ShelfSection>
        ) : null}

      </div>

      {loose.length || onOpenSource ? (
        <aside aria-label={looseTitle} className="library-shelf-side">
          {onOpenSource ? (
            <ShelfSection foldKey="library:connected" id="shelf-connected" title="Connected">
              <ConnectedSection bare activeKey={null} onOpen={onOpenSource} />
            </ShelfSection>
          ) : null}
          {loose.length ? (
          <ShelfSection foldKey="library:loose" id="shelf-loose" title={looseTitle}>
            <ul className="library-loose">
              {shownLoose.map((node) => (
                <li
                  key={node.nodeId}
                  className="library-loose-slot"
                  data-shelf-drag={node.nodeId}
                  data-shelf-place={isPlaceNode(node) ? (node.target?.nodeId ?? node.nodeId) : undefined}
                  onPointerDown={(event) => beginDrag(event, node.nodeId, false, true)}
                >
                  <PlaceRow node={node} onOpen={onOpen} onMenu={onMenu} picking={picking} />
                  <FolderIssueMark nodeId={node.target?.nodeId ?? node.nodeId} className="library-loose-issue" />
                </li>
              ))}
            </ul>
            {loose.length > LOOSE_SHOWN ? (
              <button
                type="button"
                className="today-link mt-3 inline-block"
                aria-expanded={allLoose}
                onClick={() => setAllLoose((open) => !open)}
              >
                {allLoose ? "Show fewer" : `Show all ${loose.length}`}
              </button>
            ) : null}
          </ShelfSection>
          ) : null}
        </aside>
      ) : null}

      {/* The work touched lately runs the shelf's whole width, as many cards to a row as fit. */}
      <div className="library-shelf-wide">
        {recentGroups.map((group) => (
          <ShelfSection key={group.key} foldKey={`when:${group.key}`} label={group.label} title={group.label}>
            <ShelfNotes
              items={group.items}
              now={now}
              placeOf={inkOf}
              whereOf={(node) => node.parentPath?.[node.parentPath.length - 1]}
              onOpen={onOpen}
              onMenu={onMenu}
              picking={picking}
              onMoveInto={moveInto}
            />
          </ShelfSection>
        ))}
        <div ref={mark} aria-hidden />
      </div>
    </div>
  );
}

/**
 * The next few tasks from every class, from today on. Tasks already gone by
 * stay in their class and in School; the top of the Library looks ahead.
 */
function useComingUp(now: number) {
  const school = useQuery(api.school.tasks, useAuthedArgs({ view: "current" as const }));
  const today = startOfDay(now);
  return useMemo(
    () =>
      (school?.tasks ?? [])
        .filter((task) => task.dueAt !== null && task.dueAt >= today)
        .slice(0, COMING_UP_SHOWN),
    [school, today],
  );
}

