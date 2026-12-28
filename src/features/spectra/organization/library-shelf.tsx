"use client";

import { useTypeHidden } from "./hidden-types";
import { SuggestedPlace } from "../proposals/suggestion-card";
import { useSuggestionsAt } from "../proposals/suggestions";
import { AllWorks, LibraryWorks } from "../work-units/works-sections";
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
import { useLastAnswer } from "../data/use-last-answer";
import { schoolTaskHref, useOpenSchoolTask } from "../school/open-school-task";
import { startOfDay } from "../school/school-model";
import { classWorkspaceIdentity, isClassWorkspace } from "./class-shelf";
import { DueTask } from "./due-task";
import { LibraryShelfSkeleton } from "./library-shelf-skeleton";
import { PlaceRow, type WorkPicking } from "./library-note";
import { FolderCards } from "./folder-cards";
import { relativeTime, workspaceInk } from "./node-identity";
import { groupByWhen } from "./shelf-model";
import { ShelfNotes } from "./shelf-notes";
import { useShelfGather } from "./shelf-gather";
import { WORKSPACE_DROP } from "./make-workspace";
import { applyOrder, useDragReorder } from "@/components/ui/use-drag-reorder";
import { useSpectraPreferences } from "../settings/preference-store";
import { isPlaceNode, useTreeQuickView, useWorkspaceTallies, type TreeNode, nodeObjectAttrs } from "./tree-client";
import { useLoadOnApproach } from "./use-load-on-approach";
import { shelfSelectFor, useShelfSelection } from "./shelf-selection";
import { WorkspaceMotif } from "./workspace-motif";
import { CoverCounts, type WorkspaceTally } from "./workspace-cover";

/*
 * The top of the Library as a shelf rather than a list (LIBRARY.md, "The
 * shelf"): every workspace as a book on the shelf, classes and the student's
 * own alike (a class is a workspace marked as one), the next few tasks from
 * every class, the work touched lately as cards showing what they hold, and
 * what is in no workspace. The work keeps coming as the reader scrolls,
 * newest first, by when it was touched. A class keeps the colour School
 * gives it, so it is the same thing wherever it shows, and a note wears the
 * colour of the place it lives in. A card let go on a workspace or a folder
 * moves into it, and on another card makes a folder of the two. The plain list is one press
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
function placesOf(nodes: readonly TreeNode[], book: ClassBook) {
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


/** Every workspace in the order the person keeps them, the same on Cards and in the list. */
export const orderedPlaces = (nodes: readonly TreeNode[], book: ClassBook, order: readonly string[]) => applyOrder(placesOf(nodes, book), (place) => place.node.nodeId, order);

/** A workspace as it stands on a shelf: a small cover in its own colour, with what it holds in numbers. */
function WorkspaceTile({ node, identity, tally, now, onOpen, onMenu, hold }: {
  node: TreeNode;
  identity: ClassIdentity;
  tally: WorkspaceTally | undefined;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  /** What lets it be dragged among the others, where they have an order. */
  hold?: React.HTMLAttributes<HTMLElement>;
}) {
  const shelfPick = shelfSelectFor(useShelfSelection(), node);
  return (
    <button
      type="button"
      {...hold}
      {...nodeObjectAttrs(node)}
      {...shelfPick.attrs}
      data-picked={shelfPick.selected || undefined}
      aria-pressed={shelfPick.selected || undefined}
      data-drop-node={node.nodeId}
      data-drop-kind="container"
      data-shelf-place={node.nodeId}
      data-shelf-name={node.name}
      data-life-launch
      onClick={(event) => shelfPick.click(event) || onOpen(node)}
      onContextMenu={(event) => onMenu(event, node)}
      title={identity.code ?? undefined}
      style={inkStyle(identity)}
      className="workspace-cover"
    >
      <WorkspaceMotif id={node.workspace?.workspaceId ?? node.nodeId} name={identity.subject ? identity.name : node.name} motif={node.workspace?.motif} />
      <span className="workspace-cover-name">{node.name}</span>
      <span className="workspace-cover-foot">
        <CoverCounts kinds={tally?.kinds} threads={tally?.threads}>
          {!tally ? (node.childCount === 0 ? "Empty" : "\u00a0") : tally.tasks ? `${tally.tasks} task${tally.tasks === 1 ? "" : "s"}` : node.childCount ? "Folders only" : "Empty"}
        </CoverCounts>
        <span className="workspace-cover-when">{relativeTime(node.activityAt, now)}</span>
      </span>
    </button>
  );
}

/** Some workspaces, in the order given: what Recent, Favorites and Shared hold. */
export function WorkspaceTiles({ nodes, ...rest }: { nodes: readonly TreeNode[]; now: number; onOpen: (node: TreeNode) => void; onMenu: (event: React.MouseEvent, node: TreeNode) => void }) {
  const book = useClassBook();
  const tallies = useWorkspaceTallies(nodes.flatMap((node) => (node.workspace?.workspaceId ? [node.workspace.workspaceId] : [])));
  const byId = new Map(placesOf(nodes, book).map((place) => [place.node.nodeId, place]));
  return (
    <div className="school-tiles">
      {nodes.flatMap((node) => {
        const place = byId.get(node.nodeId);
        return place ? [<WorkspaceTile key={node.nodeId} node={node} identity={place.identity} tally={node.workspace?.workspaceId ? tallies?.[node.workspace.workspaceId] : undefined} {...rest} />] : [];
      })}
    </div>
  );
}

export function LibraryShelf({
  nodes,
  loading = false,
  now,
  onOpen,
  onMenu,
  onNewWorkspace,
  picking,
  only,
}: {
  /** One kind alone, picked in the side: every work, or every workspace. */
  only?: "works" | "workspaces";
  /** The top level of the Library, as the list would show it. */
  nodes: readonly TreeNode[];
  /** The top level is still on its way. */
  loading?: boolean;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  onNewWorkspace?: () => void;
  picking?: WorkPicking;
}) {
  const book = useClassBook();
  // A task coming up opens as its planner work beside the shelf.
  const { onTaskClick } = useOpenSchoolTask();
  const recent = useTreeQuickView(only ? null : "recent", ["work"]);
  const mark = useLoadOnApproach(recent.status, recent.loadMore);
  const comingUp = useComingUp(now, !only);
  const tasksHidden = useTypeHidden("planner_task");
  const [allWorkspaces, setAllWorkspaces] = useState(false);
  const [allLoose, setAllLoose] = useState(false);
  const { preferences, update: updatePreferences } = useSpectraPreferences();
  const workspaces = orderedPlaces(nodes, book, preferences.appearance.workspaceOrder);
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
  const shownPlaces = (allWorkspaces || only ? tileOrder.order : tileOrder.order.slice(0, WORKSPACES_SHOWN)).flatMap((nodeId) => {
    const place = placeOf.get(nodeId);
    return place ? [place] : [];
  });
  const beginDrag = useShelfGather();
  const suggested = useSuggestionsAt(null, "workspace");
  const suggestedFolders = useSuggestionsAt(null, "folder", "tidy");
  // Folders kept at the top wear the same folders as inside a workspace; the rare loose work sits beside.
  const folders = nodes.filter((node) => node.kind !== "workspace" && isPlaceNode(node));
  const loose = nodes.filter((node) => !isPlaceNode(node));
  const shownLoose = allLoose ? loose : loose.slice(0, LOOSE_SHOWN);
  const looseTitle = "Loose items";
  // ManageBac's tasks are touched by every sync, not by the student; they live on each class's page.
  const recentWork = recent.nodes.filter((node) => node.source?.blueprintKey !== "planner_task");
  const recentGroups = groupByWhen(recentWork, (node) => node.activityAt, now);
  const inkOf = (node: TreeNode) => {
    const workspace = node.parentPath?.[0];
    if (!workspace) return null;
    return book.named(workspace) ?? workspaces.find((place) => place.node.name === workspace)?.identity ?? null;
  };

  if (only === "works") return <div className="library-shelf"><div className="library-shelf-wide"><AllWorks /></div></div>;
  if (loading || (!only && recent.status === "LoadingFirstPage")) return <LibraryShelfSkeleton />;

  const workspaceTiles = (
    <div ref={(node) => void (tileOrder.containerRef.current = node)} className="school-tiles" {...WORKSPACE_DROP}>
      {shownPlaces.map(({ node, identity }) => (
        <WorkspaceTile
          key={node.nodeId}
          node={node}
          identity={identity}
          tally={node.workspace?.workspaceId ? tallies?.[node.workspace.workspaceId] : undefined}
          now={now}
          onOpen={onOpen}
          onMenu={onMenu}
          hold={tileOrder.itemProps(node.nodeId)}
        />
      ))}
      {suggested.map((proposal) => (
        <SuggestedPlace key={proposal.proposalId} proposal={proposal} />
      ))}
      {onNewWorkspace ? (
        <button type="button" data-life-launch onClick={onNewWorkspace} className="library-shelf-new library-shelf-new--cover">
          New workspace
        </button>
      ) : null}
    </div>
  );
  if (only) return <div className="library-shelf"><div className="library-shelf-wide">{workspaceTiles}</div></div>;

  return (
    <div className="library-shelf">
      <div className="min-w-0">
        <LibraryWorks />
        {workspaces.length || suggested.length || onNewWorkspace ? (
          <ShelfSection foldKey="library:workspaces" id="shelf-workspaces" title="Workspaces" count={workspaces.length}>
            {workspaceTiles}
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

        {folders.length || suggestedFolders.length ? (
          <ShelfSection foldKey="library:folders" id="shelf-folders" title="Folders" count={folders.length}>
            <FolderCards folders={folders} suggested={suggestedFolders} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} onGather={beginDrag} />
          </ShelfSection>
        ) : null}

        {comingUp.length && !tasksHidden ? (
          <ShelfSection foldKey="library:coming-up" id="shelf-coming-up" title="Due soon">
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

      {loose.length ? (
        <aside aria-label={looseTitle} className="library-shelf-side">
          {loose.length ? (
          <ShelfSection foldKey="library:loose" id="shelf-loose" title={looseTitle}>
            <ul className="library-loose">
              {shownLoose.map((node) => (
                <li
                  key={node.nodeId}
                  className="library-loose-slot"
                  data-shelf-drag={node.nodeId}
                  onPointerDown={(event) => beginDrag(event, node.nodeId, true)}
                >
                  <PlaceRow node={node} onOpen={onOpen} onMenu={onMenu} picking={picking} />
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
              nodes={group.items}
              now={now}
              placeOf={inkOf}
              whereOf={(node) => node.parentPath?.[node.parentPath.length - 1]}
              onOpen={onOpen}
              onMenu={onMenu}
              picking={picking}
              onGather={beginDrag}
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
export function useComingUp(now: number, on = true) {
  const school = useLastAnswer(on ? "school-tasks" : null, useQuery(api.school.tasks, useAuthedArgs(on ? { view: "current" as const } : "skip")));
  const today = startOfDay(now);
  return useMemo(
    () =>
      (school?.tasks ?? [])
        .filter((task) => task.dueAt !== null && task.dueAt >= today)
        .slice(0, COMING_UP_SHOWN),
    [school, today],
  );
}

