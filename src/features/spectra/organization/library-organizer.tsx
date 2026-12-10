"use client";

import { HiddenTypesProvider, onlyType, useHiddenTypesChoice, useHiddenTypesSetting, useShowThreadsChoice } from "./hidden-types";
import { LoadingRows } from "@/components/ui/page-state";
import { WorkHomeCancelled } from "../bridge/device-works";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { Pencil, RotateCcw, ChevronRight, Copy, Download, FolderPlus, Link2, Lock, Palette, Share2, Star, Trash2, ArrowRight, Users } from "@/components/icons/glyph-icons";
import { ColorPalette } from "@/components/ui/color-picker";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { WORKSPACE_INKS, workspaceInk } from "./node-identity";
import { copyWorkHere } from "./shared-works";
import { SharedWithMe } from "../sharing/shared-with-me";
import { connectionHref } from "../connections/model";
import { movedWords, undoMove, useWorkspaceTransfer, type Destination } from "./workspace-transfer";
import { MoveToPicker } from "./move-to-picker";
import { useFileDrop } from "./file-drop";
import { PlacesDock } from "./places-dock";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { toast } from "@/components/ui/toast";
import { showRetryToast } from "@/components/ui/retry-toast";
import { useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { IsolatedErrorBoundary } from "@/components/global-error-boundary";
import { TrashPurgeDialog } from "../components/shell-dialogs";
import { cn } from "@/lib/utils";
import { useNow } from "@/hooks/use-now";
import { presentSync, replicaHasNativeLock } from "../bridge/status";
import { useProductOnline } from "../bridge/use-product-online";
import { LibrarySyncStrip } from "../bridge/library-sync-strip";
import { FolderIssuesProvider } from "../bridge/folder-issues";
import { ArtifactComposer } from "./artifact-composer";
import { cueFromPresentation, type SyncCue, type SyncSource } from "@/features/spectra/sync/states";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  blueprintChoices,
  createDefaultArtifactPayload,
} from "../components/artifact-blueprint-sheet";
import {
  useTreeActions,
  useTreeChildren,
  useTreeContainers,
  useTreePath,
  useTreeQuickView,
  useTreeSearch,
  useTreeTrash,
  treeFailureMessage,
  type TreeNode,
} from "./tree-client";
import {
  EMPTY_SELECTION,
  pickIntent,
  expandedAncestorsForPath,
  isOpenWorkNode,
  opensOnPlainClick,
  filterRows,
  pruneSelection,
  resolveKey,
  selectAll,
  selectRow,
  selectedWorkSourceIds,
  sortRows,
  titleSearchMatch,
  windowRange,
  pickRailRange,
  type SortDirection,
  type SortKey,
} from "./tree-model";
import { IconButton } from "@/components/ui/icon-button";
import { useOrganizerDrag } from "./organizer-drag";
import { FolderOrigin } from "./source-origin";
import { DisconnectedFolderBanner, FROM_ANYWHERE, matchesFrom, SurfaceFromFilter, type FromFilter } from "./from-source";
import type { ConnectedSource } from "./connected-section";
import { useConnectedSources } from "./connected-section";
import { SyncQuestions, SyncSettingsDialog } from "../sync/sync-settings";
import { menuBlocks } from "../app-map";
import { OrganizerRail, type OrganizerLocation } from "./organizer-rail";
import { OrganizerRow, ROW_HEIGHT, type RowCallbacks } from "./organizer-row";
import { useRowPeek } from "./row-peek";
import { spectraBus } from "../events";
import type { SpectraCommandOutcome } from "../events/contracts";
import { subscribeIdleSurfaceRefresh } from "../data/idle-surface";
import {
  SurfaceHiddenTypes,
  SurfaceMoreMenu,
  SurfaceAddButton,
  SurfaceNewButton,
  SurfaceSearch,
  SurfaceSelectToggle,
  SurfaceShowMenu,
  SurfaceViewSwitch,
  type BlueprintChoiceKey,
} from "./surface-chrome";
import { Columns3, LayoutGrid, Rows3 } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { beginCreation, sendInto } from "../life/use-life";
import { ClassShelf, classWorkspaceIdentity, isClassWorkspace } from "./class-shelf";
import { LibraryShelf } from "./library-shelf";
import { LibraryShelfSkeleton } from "./library-shelf-skeleton";
import { FolderShelf } from "./folder-shelf";
import { ArrivingRows, ArrivingShelf, MovingFilesProvider, useMovingFiles, useMovingFilesHere } from "./moving-files";
import { useSubPageSlide } from "@/components/ui/sub-page";
import { LibraryCrumbs, crumbSteps } from "./library-crumbs";
import { useLibraryView, useQuickPane } from "./library-view";
import type { WorkPicking } from "./library-note";
import { useClassBook } from "../school/use-class-book";
import { reach } from "../onboarding/first-run";
import { AddSheet, type AddSheetRequest, type Place } from "./add-sheet";
import { useLibraryIndexCatchUp } from "../library-index/library-index";
import { ShelfSelectionProvider, type ShelfSelection } from "./shelf-selection";
import { SelectionBar } from "./selection-bar";
import { ExportDialog } from "./export-dialog";
import { exportable, type ExportWork } from "../files/export-plan";

/**
 * The Library, as a filesystem.
 *
 * One hierarchy, one surface: a rail of containers on the left (closed and
 * opened from the bar) and one level of rows on the right. Recent, Favorites, Shared and type filters are ways of
 * looking at that hierarchy, not separate places — which is why they change the
 * rows and nothing else, and why every one of them can still be dragged out of.
 *
 * Everything on screen is a live Convex subscription. A rename in a split pane
 * moves this row while the reader watches it; nothing here refetches.
 */

export type OrganizerScope = {
  /** The subtree this surface is confined to. */
  nodeId: string;
  /** What the reader calls it — the rail's root and the first breadcrumb. */
  label: string;
};

export type LibraryOrganizerProps = {
  onOpenWork: (artifactId: string) => void;
  onOpenThread: (threadId: string, title: string) => void;
  onShareWork?: (artifactId: string) => void;
  /** Picks or unpicks a work; its name and type say what it is where the loaded work does not have it. */
  onToggleContext?: (artifactId: string, work: { title: string; type?: string }) => void;
  /** Replaces the composer's selected work with this set (list range-select). */
  onSelectWork?: (artifactIds: string[], named: ReadonlyMap<string, string>) => void;
  contextIds?: ReadonlySet<string>;
  /** One file in as a copy; `quiet` leaves the saying to the Add sheet. Resolves with the new work, or null. */
  onImportFile?: (file: File, parentNodeId?: string | null, options?: { quiet?: boolean }) => Promise<string | null>;
  /** Create a workspace exactly where this surface is currently standing. */
  /** Starts a workspace there, with the name typed in the composer if any. */
  onNewWorkspace?: (parentNodeId: string | null, name?: string) => void;
  importing?: boolean;
  /** Where to open. Used by a workspace route to scope the surface (D32). */
  initialNodeId?: string | null;
  /**
   * Confine the surface to one subtree. A workspace's List view is the Library
   * scoped to that workspace — the same grammar, not a second program — so
   * nothing above the scope is reachable and search, quick views and new work
   * all stay inside it.
   */
  scope?: OrganizerScope | null;
  /** Hidden when the host already provides a location strip of its own. */
  showBreadcrumbs?: boolean;
  /** Hidden when the host owns the rail (a workspace hub has its own). */
  showRail?: boolean;
  /**
   * Called when the reader navigates, so a host route can follow along, with
   * the folder they left when they were in one.
   */
  onLocationChange?: (nodeId: string | null, from?: string | null) => void;
  /**
   * The folder the host asks for, as its own Back and Forward walk the
   * reader's steps. Only a change moves the surface; null is the top.
   */
  folderId?: string | null;
  /** Steps into a workspace, at a folder inside it when one is named. */
  onOpenWorkspace?: (workspaceId: string, nodeId?: string) => void;
  /** Steps out of the scope to the top of the Library, or to a folder outside every workspace. */
  onLeaveScope?: (nodeId?: string) => void;
  /**
   * The host surface's own controls, rendered inside this one toolbar row.
   *
   * A workspace hub has a view switch and a finder of its own, and putting them
   * in a band above this header gave the reader two rows of chrome and two
   * search boxes for one surface. They belong in the same row as the location
   * they act on — lead before the breadcrumb, trail after New.
   */
  toolbarLead?: ReactNode;
  /** Rows and cards become a selection the composer answers from. */
  selecting?: boolean;
  onToggleSelect?: () => void;
  /** Turns rows and cards into a picker for the composer's context. */
  selectionMode?: boolean;
  selectedObjectKeys?: Set<string>;
  /** Work currently open in the adjacent studio, independent of picker state. */
  activeWorkId?: string;
  /** A create is in flight somewhere on the surface. */
  busy?: boolean;
  /** A fresh account gets teaching copy instead of a generic empty folder. */
  firstRun?: boolean;
};

type MenuState = {
  x: number;
  y: number;
  /** Empty means the reader right-clicked the surface itself. */
  nodeIds: string[];
};

type ReplicaPresentationRow = {
  replicas: Parameters<typeof presentSync>[0]["replicas"];
  pendingCount: number;
};

/**
 * A row still moving on its own: a write queued for a device, or Office
 * holding the file. The device acknowledges these without any action in the
 * browser, so a parked snapshot would keep "Waiting for Office" or "Syncing"
 * on screen until the next focus or idle refresh, minutes later.
 */
export function replicaRowsInFlight(rows: ReadonlyArray<ReplicaPresentationRow>) {
  return rows.some(
    (row) =>
      row.pendingCount > 0 ||
      row.replicas.some(
        (replica) => replica.state === "pending" || replicaHasNativeLock(replica),
      ),
  );
}

export function ReplicaPresentationLoader({
  onRows,
}: {
  onRows: (
    rows:
      | ReadonlyArray<{
          workId: string;
          replicas: Parameters<typeof presentSync>[0]["replicas"];
          openConflictCount: number;
          pendingCount: number;
        }>
      | undefined,
  ) => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const [live, setLive] = useState(true);
  const rows = useQuery(
    api.replicas.presentationsForAccount,
    isAuthenticated && live ? {} : "skip",
  );
  useEffect(() => {
    if (rows === undefined) return;
    onRows(rows);
    // Park only a settled answer; stay subscribed while a write is in flight
    // so its acknowledgement replaces the waiting label as soon as it lands.
    if (!replicaRowsInFlight(rows)) setLive(false);
  }, [onRows, rows]);
  useEffect(() => {
    const refresh = () => setLive(true);
    const stopIdle = subscribeIdleSurfaceRefresh(refresh);
    const stopBus = spectraBus.on("workspace.refreshRequested", refresh);
    return () => {
      stopIdle();
      stopBus();
    };
  }, []);
  return null;
}

const QUICK_LABELS = { recent: "Recent", favorites: "Favorites", shared: "Shared" } as const;
const VIEW_CHOICES = [
  { key: "shelf", label: "Overview", icon: LayoutGrid },
  { key: "list", label: "List", icon: Rows3 },
] as const;

/** What a quick view of the Library lists: never threads. */
const PLACES_AND_WORK: TreeNode["kind"][] = ["folder", "workspace", "work"];

/** Tried once by itself, since most failures here pass; then it asks. */
function LibraryFailure({ onRetry, attempt }: { onRetry: () => void; attempt: number }) {
  useEffect(() => {
    if (attempt > 0) return;
    const timer = window.setTimeout(onRetry, 1_200);
    return () => window.clearTimeout(timer);
  }, [attempt, onRetry]);
  if (attempt === 0) return <LoadingRows count={6} label="Opening the Library again" className="p-4" />;
  return (
    <div role="alert" className="p-4 text-body text-[var(--text-secondary)]">
      <p>The Library didn&apos;t load. Your artifacts are safe.</p>
      <Button className="mt-3" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function LibraryOrganizer(props: LibraryOrganizerProps) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const hiddenTypes = useHiddenTypesChoice();
  return (
    <IsolatedErrorBoundary
      key={`${props.scope?.nodeId ?? "root"}:${attempt}`}
      fallback={({ offline }) =>
        offline ? (
          <p role="status" className="p-4 text-body text-[var(--text-secondary)]">
            You’re offline. The Library comes back when you are.
          </p>
        ) : (
          <LibraryFailure onRetry={retry} attempt={attempt} />
        )
      }
    >
      <HiddenTypesProvider value={hiddenTypes}>
        <MovingFilesProvider>
          <FolderIssuesProvider>
            <LibraryOrganizerContent {...props} />
          </FolderIssuesProvider>
        </MovingFilesProvider>
      </HiddenTypesProvider>
    </IsolatedErrorBoundary>
  );
}

function LibraryOrganizerContent(props: LibraryOrganizerProps) {
  useLibraryIndexCatchUp();
  return <LibraryOrganizerBody {...props} />;
}

function LibraryOrganizerBody({
  onOpenWork,
  onOpenThread,
  onShareWork,
  onToggleContext,
  onSelectWork,
  contextIds,
  onImportFile,
  onNewWorkspace,
  importing = false,
  initialNodeId = null,
  scope = null,
  showBreadcrumbs = true,
  showRail = true,
  onLocationChange,
  folderId,
  onOpenWorkspace,
  onLeaveScope,
  toolbarLead,
  selecting,
  onToggleSelect,
  selectionMode = false,
  activeWorkId,
  busy: hostBusy = false,
  firstRun = false,
}: LibraryOrganizerProps) {
  const now = useNow(60_000);
  const book = useClassBook();
  const productOnline = useProductOnline();
  const moving = useMovingFiles();
  const [replicaRows, setReplicaRows] = useState<
    | ReadonlyArray<{
        workId: string;
        replicas: Parameters<typeof presentSync>[0]["replicas"];
        openConflictCount: number;
        pendingCount: number;
      }>
    | undefined
  >(undefined);
  const syncByWorkId = useMemo(() => {
    const replicaPresentations = replicaRows;
    const map = new Map<string, { cue: SyncCue; source?: SyncSource }>();
    for (const row of replicaPresentations ?? []) {
      const presentation = presentSync({
        replicas: row.replicas,
        openConflictCount: row.openConflictCount,
        replicaPendingCount: row.pendingCount,
        online: productOnline,
      });
      map.set(row.workId, {
        cue: cueFromPresentation(presentation),
        ...(row.replicas.some((replica) => replica.kind === "local") ? { source: "computer" as const } : {}),
      });
    }
    return map;
  }, [productOnline, replicaRows]);
  const actions = useTreeActions();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  /* The scope is the floor. Everything that talks about "the top" — the rail's
     root button, the first breadcrumb, where a new folder lands — means this
     node when there is one, and the account root when there is not. */
  const floorId = scope?.nodeId ?? null;
  const floorLabel = scope?.label ?? "Library";

  const [location, setLocation] = useState<OrganizerLocation>({
    kind: "folder",
    nodeId: initialNodeId ?? floorId,
  });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [syncSettingsFor, setSyncSettingsFor] = useState<string | null>(null);
  const [term, setTerm] = useState("");
  /** Kinds of work put out of sight, kept on this device; `only` when one is left. */
  const [hidden, setHidden] = useHiddenTypesSetting();
  const [threadsShown, setThreadsShown] = useShowThreadsChoice();
  /** Narrowed to one source (From), for this visit only. */
  const [fromFilter, setFromFilter] = useState<FromFilter>(FROM_ANYWHERE);
  const only = onlyType(hidden);
  const [sortKey, setSortKey] = useState<"manual" | SortKey>("manual");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const [menu, setMenu] = useState<MenuState | null>(null);
  // Folders being given a colour, and where the menu that asked for it stood.
  const [colouring, setColouring] = useState<{ x: number; y: number; nodes: TreeNode[] } | null>(null);
  // Things being moved with Move to…, and where the menu that asked stood.
  const [movingTo, setMovingTo] = useState<{ x: number; y: number; nodes: TreeNode[] } | null>(null);
  const [exporting, setExporting] = useState<ExportWork[] | null>(null);
  const setNodeColor = useMutation(api.orgTree.setColor);
  const seenReturned = useMutation(api.orgTree.seenReturned);
  const keepInSpectra = useMutation(api.sourceMounts.keepInSpectra);
  const makeWorkspace = useMutation(api.spectraWorkspaces.fromFolder);
  const transfer = useWorkspaceTransfer();
  // The workspaces a menu can send things to, read only while a menu is open.
  const topPlaces = useTreeContainers(null, Boolean(menu?.nodeIds.length));
  const destinations = useMemo<Destination[]>(
    () => [
      { nodeId: null, name: "Library home" },
      ...topPlaces.nodes
        .filter((node) => node.kind === "workspace" && node.workspace?.status !== "archived")
        .map((node) => ({ nodeId: node.nodeId, name: node.name, workspaceId: node.workspace?.workspaceId })),
    ],
    [topPlaces.nodes],
  );
  const [busy, setBusy] = useState(false);
  const [purgeConfirm, setPurgeConfirm] = useState<{
    nodeIds: string[];
    names: string[];
    emptying: boolean;
  } | null>(null);
  /* Shelf or list, kept on this device for every place (LIBRARY.md, "Views");
     the list keeps a quick access pane at its side, as File Explorer does. */
  const [view, setView] = useLibraryView();
  const [paneOpen, togglePane] = useQuickPane();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();
  const connected = useConnectedSources();
  // Each computer's synced folder, by its Library folder, with the computer's state.
  const sourcesByKey = useMemo(
    () => new Map<string, ConnectedSource>(((connected?.sources ?? []) as ConnectedSource[]).map((entry) => [entry.key, entry])),
    [connected],
  );
  const syncedRoots = useMemo(
    () => new Map<string, SyncCue>((connected?.syncedRoots ?? []).map((root) => [root.nodeId, { state: root.state, why: root.why }])),
    [connected],
  );
  const frameRef = useRef(0);
  /* Every node the surface has seen, so a drop target's ancestry can be checked
     without another query. Cheap: it is only ever read during a drag. */
  const seenRef = useRef(new Map<string, TreeNode>());

  const searchHelpId = useId();
  const searching = term.trim().length >= 2;
  const inFolder = location.kind === "folder";
  const currentParentId = inFolder ? location.nodeId : null;
  const [adding, setAdding] = useState<AddSheetRequest | null>(null);
  /** Where Add puts things unless the person picks another place: the folder on screen. */
  const herePlace = (): Place =>
    currentParentId
      ? { nodeId: currentParentId, name: crumbsNow.current.at(-1)?.label ?? "this folder" }
      : { nodeId: null, name: "your Library" };
  const herePlaceRef = useRef(herePlace);
  herePlaceRef.current = herePlace;
  useEffect(
    () => spectraBus.handle("library.add", ({ sourceKey }) => setAdding({ sourceKey, place: herePlaceRef.current() })),
    [],
  );
  const currentParentRef = useRef(currentParentId);
  currentParentRef.current = currentParentId;

  /* Asked for by address (Ctrl+K, a link): `?view=trash` opens a view,
     `?new=document` starts one, `?add=<source>` opens the Add sheet there,
     `?folder=<nodeId>` opens a folder.
     Each is done once, then dropped from the address so Back and a reload
     land on the Library itself. */
  const searchParams = useSearchParams();
  const asked = scope ? null : (["view", "new", "add", "source", "folder"] as const).find((key) => searchParams.get(key));
  const askedValue = asked ? searchParams.get(asked) : null;
  const askRef = useRef({ createWorkHere: (_kind: BlueprintChoiceKey) => {}, createFolderHere: () => {}, moveTo: (_next: OrganizerLocation) => {} });
  useEffect(() => {
    if (!asked || !askedValue) return;
    // A source opens by its name, so it waits for the list (Connections' "Show in Library").
    if (asked === "source" && !connected) return;
    if (asked === "source") {
      const source = (connected?.sources ?? []).find((entry) => entry.key === askedValue);
      // A source has no page of its own: its synced folder opens, or the list narrows to it.
      const root = (connected?.syncedRoots ?? []).find((entry) => entry.sourceKey === askedValue);
      if (root) askRef.current.moveTo({ kind: "folder", nodeId: root.nodeId });
      else if (source) setFromFilter(source.key);
    } else if (asked === "folder") {
      // A folder named by Connections ("Show in Library" on a synced folder).
      askRef.current.moveTo({ kind: "folder", nodeId: askedValue });
    } else if (asked === "view") {
      if (askedValue === "trash") askRef.current.moveTo({ kind: "trash" });
      else if (askedValue === "recent" || askedValue === "favorites" || askedValue === "shared") askRef.current.moveTo({ kind: "quick", view: askedValue });
    } else if (asked === "new") {
      if (askedValue === "folder") askRef.current.createFolderHere();
      else if (blueprintChoices.some((choice) => choice.key === askedValue)) askRef.current.createWorkHere(askedValue as BlueprintChoiceKey);
    } else {
      setAdding({ sourceKey: askedValue, place: herePlaceRef.current() });
    }
    const rest = new URLSearchParams(window.location.search);
    rest.delete(asked);
    const query = rest.toString();
    router.replace(`${window.location.pathname}${query ? `?${query}` : ""}`, { scroll: false });
  }, [asked, askedValue, router, connected]);

  // Folder/class shelves own their paginated reads. Keep the hidden list
  // unsubscribed; the root shelf still uses this query for its places.
  const nestedShelf = inFolder && currentParentId !== null && !searching &&
    view === "shelf" && renamingId === null;
  const children = useTreeChildren(currentParentId, {
    enabled: inFolder && !searching && !nestedShelf,
    sortKey,
    direction: sortDirection,
    withoutThreads: !threadsShown,
  });
  /* Threads are kept out of the list until the reader ticks "Show threads"; search reaches them either way. */
  const search = useTreeSearch(term, undefined, floorId, only ?? undefined);
  const quick = useTreeQuickView(
    !searching && location.kind === "quick" ? location.view : null,
    PLACES_AND_WORK,
    floorId,
    only ?? undefined,
  );
  const trash = useTreeTrash(!searching && location.kind === "trash");
  const path = useTreePath(inFolder ? location.nodeId : null);
  /* A folder opened from a link or a tab after it went to the Trash says so: nothing can be added to it until it is back. */
  const trashedHere = path ? [...path.ancestors, path.node].find((node) => node.trashedAt !== undefined) : undefined;

  /* A flat listing is one that shows nodes from all over the tree. It cannot be
     reordered — there is no single sibling list to reorder within — and it earns
     a location column instead. */
  const flat = searching || location.kind !== "folder";

  const source = searching
    ? search.results
    : location.kind === "quick"
      ? quick.nodes
      : location.kind === "trash"
        ? trash
        : children.nodes;
  const page = searching ? search : location.kind === "quick" ? quick : children;
  const paginated = location.kind !== "trash" || searching;
  const loading = source === null || (paginated && page.status === "LoadingFirstPage");
  const hasMore = paginated && (page.status === "CanLoadMore" || page.status === "LoadingMore");

  const rows = useMemo(() => {
    const typed = filterRows(source ?? [], hidden, flat && location.kind !== "trash" ? (only ?? "all") : "all");
    const base = fromFilter === FROM_ANYWHERE ? typed : typed.filter((node) => matchesFrom(node, fromFilter));
    if (!flat || sortKey === "manual") return base;
    return sortRows(base, sortKey, sortDirection);
  }, [source, hidden, only, sortKey, sortDirection, flat, location.kind, fromFilter]);

  /* Files from the computer land in the folder or place they are let go on. */
  const fileDrop = useFileDrop({
    here: inFolder && !searching ? currentParentId : undefined,
    nameOf: (nodeId) =>
      nodeId === null ? "General" : seenRef.current.get(nodeId)?.name ?? (nodeId === currentParentId ? crumbsNow.current.at(-1)?.label : undefined) ?? "the folder",
    upload: onImportFile ? (file, parentNodeId) => onImportFile(file, parentNodeId, { quiet: true }) : undefined,
    onOpen: (nodeId) => navigate({ kind: "folder", nodeId }),
  });

  /* The folder on screen is a synced folder whose account is gone. */
  const hereRoot = inFolder && currentParentId ? connected?.syncedRoots.find((root) => root.nodeId === currentParentId) : undefined;
  const disconnectedHere = hereRoot?.state === "no-access" && path?.node.nodeId === currentParentId ? sourcesByKey.get(hereRoot.sourceKey) : undefined;

  /* A quick view filters as it reads (Shared keeps only shared things), so a
     page can come back short. Keep reading until the view has enough to show
     or the Library has nothing more, instead of asking for Load more. */
  const autoLoads = useRef(0);
  const quickKey = location.kind === "quick" ? location.view : null;
  useEffect(() => {
    autoLoads.current = 0;
  }, [quickKey]);
  useEffect(() => {
    if (!quickKey || searching || loading || page.status !== "CanLoadMore" || rows.length >= 30 || autoLoads.current >= 12) return;
    autoLoads.current += 1;
    page.loadMore(100);
  }, [quickKey, searching, loading, page, rows.length]);

  // Picking keeps the shelf: its cards are picked where they stand.
  const atShelfRoot = inFolder && currentParentId === null && !scope;
  const arrivingHere = useMovingFilesHere(inFolder && !searching ? currentParentId : undefined);
  const folderShelf = inFolder && currentParentId !== null && path?.node.nodeId === currentParentId ? path.node : null;
  /* A class's workspace opens as the class (LIBRARY.md, "A class"), with the
     same switch to its plain rows. */
  const classFolder =
    inFolder && currentParentId !== null && isClassWorkspace(path?.node)
      ? path!.node
      : null;
  const shelfable = inFolder && !searching;
  // Shelf cards have no name field. Use the existing row editor during a
  // rename, then return to the reader's chosen view without changing it.
  const shelf = shelfable && view === "shelf" && renamingId === null;

  const picking = useMemo<WorkPicking | undefined>(
    () =>
      selectionMode && onToggleContext
        ? {
            has: (node) => Boolean(node.sourceId && contextIds?.has(node.sourceId)),
            toggle: (node) => {
              if (node.sourceId) onToggleContext(node.sourceId, { title: node.name, type: node.typeKey });
            },
            hasWork: (workId) => Boolean(contextIds?.has(workId)),
            toggleWork: (workId, meta) => onToggleContext(workId, meta),
          }
        : undefined,
    [contextIds, onToggleContext, selectionMode],
  );

  const firstResult = !loading ? rows[0] : undefined;
  const selectedSearchResult = rows.find((row) => row.nodeId === selection.cursorId);

  const nodesById = useMemo(() => {
    const map = seenRef.current;
    for (const node of rows) map.set(node.nodeId, node);
    for (const ancestor of path?.ancestors ?? [])
      map.set(ancestor.nodeId, ancestor);
    if (path?.node) map.set(path.node.nodeId, path.node);
    return map;
  }, [rows, path]);

  const noteNodes = useCallback((nodes: readonly TreeNode[]) => {
    for (const node of nodes) seenRef.current.set(node.nodeId, node);
  }, []);

  /* Ordinary scrolling loads the next page as the reader approaches the end. */
  const { status: pageStatus, loadMore: loadMorePage } = page;
  useEffect(() => {
    if (!paginated || rows.length === 0) return;
    if (pageStatus !== "CanLoadMore") return;
    const remaining = rows.length * ROW_HEIGHT - scrollTop - viewportHeight;
    if (remaining >= ROW_HEIGHT * 12) return;
    // Convex guards loadMore once per cursor. Row count is not a cursor:
    // filtered pages can legitimately return zero additional visible rows.
    loadMorePage(50);
  }, [
    paginated,
    pageStatus,
    loadMorePage,
    rows.length,
    scrollTop,
    viewportHeight,
  ]);

  /* The account's floor, guaranteed rather than guessed: General exists and
     every workspace has a node (D31, D32). It used to run only when the top
     level looked empty, which meant a workspace created by a path that forgot
     to place it stayed invisible forever. The call is idempotent and costs one
     indexed lookup per workspace, so it runs once per mount at the top level.
     A scoped surface never does this: it is not looking at the top level. */
  const rootsEnsured = useRef(false);
  useEffect(() => {
    if (rootsEnsured.current || scope) return;
    if (!inFolder || currentParentId !== null || searching) return;
    if (children.status === "LoadingFirstPage") return;
    rootsEnsured.current = true;
    void actionsRef.current.ensureRoots().catch(() => {
      rootsEnsured.current = false;
    });
  }, [inFolder, currentParentId, searching, children.status, scope]);

  /* Keep the path to the current folder visible, but do not force the current
     folder's own children open. A selected tree item and an expanded tree item
     are separate states; conflating them made the current folder impossible
     to collapse. */
  useEffect(() => {
    if (!path) return;
    const ids = expandedAncestorsForPath(path);
    setExpanded((current) => {
      if (ids.every((id) => current.has(id))) return current;
      return new Set([...current, ...ids]);
    });
  }, [path]);

  useEffect(() => {
    setSelection((current) => pruneSelection(current, rows));
  }, [rows]);

  const measure = useCallback(() => {
    const element = scrollRef.current;
    if (element) setViewportHeight(element.clientHeight);
  }, []);
  useEffect(() => {
    measure();
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure]);

  const moveTo = useCallback((next: OrganizerLocation) => {
    setLocation(next);
    setSelection(EMPTY_SELECTION);
    setRenamingId(null);
    setScrollTop(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, []);
  const navigate = useCallback(
    (next: OrganizerLocation) => {
      // The Trash is the whole Library's: inside a place it opens at the
      // Library itself, under its own header rather than the place's.
      if (scope && next.kind === "trash") {
        router.push("/library?view=trash");
        return;
      }
      moveTo(next);
      if (next.kind === "folder")
        onLocationChange?.(next.nodeId, location.kind === "folder" ? location.nodeId : undefined);
    },
    [location, moveTo, onLocationChange, router, scope],
  );
  const askedFolderRef = useRef(folderId);
  useEffect(() => {
    if (folderId === undefined || folderId === askedFolderRef.current) return;
    askedFolderRef.current = folderId;
    const target = folderId ?? floorId;
    if (location.kind !== "folder" || location.nodeId !== target) moveTo({ kind: "folder", nodeId: target });
  }, [floorId, folderId, location, moveTo]);

  const setWorksShared = useMutation(api.workspaceSharing.setWorksShared);
  const run = useCallback(async function execute(
    label: string,
    operation: () => Promise<unknown>,
    failureToastId?: string | number,
  ) {
    setBusy(true);
    try {
      await operation();
      if (failureToastId !== undefined) toast.dismiss(failureToastId);
    } catch (error) {
      if (error instanceof WorkHomeCancelled) return;
      showRetryToast(
        treeFailureMessage(error, label),
        (id) => execute(label, operation, id),
        { id: failureToastId },
      );
    } finally {
      setBusy(false);
    }
  }, []);

  /* Application commands and visible Library gestures share these exact tree
     mutations. The handler is semantic and awaitable; choreography may point
     at this surface, but it never performs the write itself. */
  useEffect(() => {
    const removeOrganize = spectraBus.handle(
      "library.organize",
      async (input) => {
        if (input.action === "create_folder") {
          if (!input.name?.trim())
            throw new Error("LIBRARY_FOLDER_NAME_REQUIRED");
          await actionsRef.current.createFolder(
            input.name.trim(),
            input.destinationId ?? currentParentRef.current,
          );
          return {
            status: "completed",
            message: "Library folder created.",
          } satisfies SpectraCommandOutcome;
        }
        if (input.targetIds.length === 0)
          throw new Error("LIBRARY_TARGETS_REQUIRED");
        if (input.action === "rename") {
          if (input.targetIds.length !== 1 || !input.name?.trim())
            throw new Error("LIBRARY_RENAME_PARAMS_REQUIRED");
          await actionsRef.current.rename(
            input.targetIds[0]!,
            input.name.trim(),
          );
          return {
            status: "completed",
            message: "Library item renamed.",
          } satisfies SpectraCommandOutcome;
        }
        if (!input.destinationId)
          throw new Error("LIBRARY_DESTINATION_REQUIRED");
        if (input.action === "move") {
          await actionsRef.current.move(input.targetIds, input.destinationId);
          return {
            status: "completed",
            message: "Moved.",
          } satisfies SpectraCommandOutcome;
        }
        for (const nodeId of input.targetIds)
          await actionsRef.current.createReference(nodeId, input.destinationId);
        return {
          status: "completed",
          message: "Library references created.",
        } satisfies SpectraCommandOutcome;
      },
    );
    const removeDelete = spectraBus.handle(
      "library.delete",
      async ({ targetIds }) => {
        if (!targetIds.length) throw new Error("LIBRARY_TARGETS_REQUIRED");
        await actionsRef.current.trash(targetIds);
        return {
          status: "completed",
          message: "Moved to Trash.",
        } satisfies SpectraCommandOutcome;
      },
    );
    return () => {
      removeOrganize();
      removeDelete();
    };
  }, []);

  /* A folder opened from where it is also shown (a workspace, say) keeps the
     path that led to it, rather than jumping to the one it lives at. */
  const [enteredThrough, setEnteredThrough] = useState<{ nodeId: string; steps: ReturnType<typeof crumbSteps> } | null>(null);
  const crumbsNow = useRef<ReturnType<typeof crumbSteps>>([]);
  const openNode = useCallback(
    (node: TreeNode) => {
      // A workspace is a place: it opens on its own, unless it is where this surface already stands.
      const place = node.kind === "workspace" ? node.workspace?.workspaceId : undefined;
      if (place && onOpenWorkspace && node.nodeId !== floorId) {
        onOpenWorkspace(place);
        return;
      }
      if (node.kind === "folder" || node.kind === "workspace") {
        // Opened: a folder marked "New files" has been seen.
        if (node.returned) void seenReturned({ nodeId: node.nodeId as Id<"orgNodes"> }).catch(() => undefined);
        navigate({ kind: "folder", nodeId: node.nodeId });
        return;
      }
      const target = node.kind === "link" ? node.target : null;
      if (node.kind === "link" && !target?.available) {
        toast.error("That reference points at something that is gone.");
        return;
      }
      const kind = target?.kind ?? node.kind;
      const sourceId = target?.sourceId ?? node.sourceId;
      const name = target?.name ?? node.name;
      if (kind === "work" && node.source?.available === false) {
        toast.error("That reference points at something that is gone.");
        return;
      }
      if (target && (kind === "folder" || kind === "workspace")) {
        setEnteredThrough(location.kind === "folder" ? { nodeId: target.nodeId, steps: crumbsNow.current } : null);
        navigate({ kind: "folder", nodeId: target.nodeId });
        return;
      }
      if (!sourceId) return;
      if (kind === "work") onOpenWork(sourceId);
      else if (kind === "thread") onOpenThread(sourceId, name);
    },
    [floorId, location, navigate, onOpenThread, onOpenWork, onOpenWorkspace, seenReturned],
  );

  const moveNodes = useCallback(
    (
      nodeIds: string[],
      parentId: string | null,
      neighbours?: { beforeSiblingId?: string; afterSiblingId?: string },
    ) => {
      // A place outside this list (the places dock) names itself on the page.
      const destination = parentId
        ? (nodesById.get(parentId)?.name ?? document.querySelector<HTMLElement>(`[data-drop-node="${CSS.escape(parentId)}"][data-shelf-name]`)?.dataset.shelfName)
        : floorLabel;
      void run("That move did not go through.", async () => {
        const result = await actions.move(nodeIds, parentId, neighbours);
        // "Add A to B" (LIFE.md, send): the folder that took it in pulses.
        if (!neighbours) sendInto(dropTarget(parentId));
        if (!neighbours)
          toast.success(movedWords(nodeIds.map((nodeId) => ({ name: nodesById.get(nodeId)?.name ?? "That item" })), destination ?? floorLabel), {
            action: undoMove(actions, result.previous),
          });
      });
    },
    [actions, nodesById, run, floorLabel],
  );

  const referenceNodes = useCallback(
    (nodeIds: string[], parentId: string | null) => {
      void run("That reference could not be filed.", async () => {
        for (const nodeId of nodeIds)
          await actions.createReference(nodeId, parentId);
        sendInto(dropTarget(parentId));
        toast.success(
          nodeIds.length === 1
            ? "Reference filed. The original stayed where it was."
            : `${nodeIds.length} references filed.`,
        );
      });
    },
    [actions, run],
  );

  const { drag, beginDrag, consumeSuppressedClick } = useOrganizerDrag({
    nodesById,
    rows,
    currentParentId,
    allowReorder: sortKey === "manual" && !flat,
    onMove: moveNodes,
    onReference: referenceNodes,
    onRejected: (reason) => toast.message(reason),
    // Works dropped on the work open beside the Library open side by side with it.
    onBeside: (nodeIds, besideId, side) => {
      const works = nodeIds
        .map((id) => nodesById.get(id))
        .filter((node): node is TreeNode => Boolean(node?.sourceId) && node!.sourceId !== besideId)
        .map((node) => ({ id: node.sourceId!, title: node.name, ...(node.typeKey ? { type: node.typeKey } : {}) }));
      if (works.length) spectraBus.emit("work.tileBeside", { besideId, side, works });
    },
  });

  const trashNodes = useCallback(
    (nodeIds: string[]) => {
      void run("Those items stayed where they were.", async () => {
        await actions.trash(nodeIds);
        toast.success(
          nodeIds.length === 1
            ? "Moved to Trash."
            : `Moved ${nodeIds.length} items to Trash.`,
          {
            action: {
              label: "Undo",
              /* An Undo that fails must say so; a silent failure leaves the
                 reader believing the items came back. */
              onClick: () =>
                void run("Those items are still in the Trash.", () =>
                  actions.restore(nodeIds),
                ),
            },
          },
        );
      });
    },
    [actions, run],
  );

  const requestPurge = useCallback((nodes: TreeNode[], emptying = false) => {
    if (nodes.length === 0) return;
    setPurgeConfirm({
      nodeIds: nodes.map((node) => node.nodeId),
      names: nodes.map((node) => node.name),
      emptying,
    });
  }, []);

  const confirmPurge = useCallback(() => {
    if (!purgeConfirm) return;
    const { nodeIds, emptying } = purgeConfirm;
    void run("Those items stayed in the Trash.", async () => {
      await actions.purge(nodeIds);
      setPurgeConfirm(null);
      toast.success(
        emptying
          ? "Trash emptied."
          : nodeIds.length === 1
            ? "Deleted forever."
            : `Deleted ${nodeIds.length} items forever.`,
      );
    });
  }, [actions, purgeConfirm, run]);

  /* Named in the composer, or named where it lands when it came without one. */
  const createFolderHere = useCallback((typed?: string) => {
    const name = typed?.trim() || undefined;
    void run("The folder was not created.", async () => {
      const creation = beginCreation({ into: "item" });
      const created = await actions.createFolder(name || "New folder", currentParentId).catch((error: unknown) => {
        creation.cancel();
        throw error;
      });
      creation.land(`node:${created.nodeId}`);
      if (!name) setRenamingId(created.nodeId);
      setSelection({
        ids: new Set([created.nodeId]),
        anchorId: created.nodeId,
        cursorId: created.nodeId,
      });
    });
  }, [actions, currentParentId, run]);

  /**
   * Make one piece of work, in one named place.
   *
   * The toolbar's New menu reaches this with the place the reader is standing
   * (CANON D43), so it never asks for something their click already answered.
   */
  const createWorkAt = useCallback(
    (blueprintKey: BlueprintChoiceKey, parentId: string | null, title?: string) =>
      run("The artifact was not created.", async () => {
        const payload = createDefaultArtifactPayload(blueprintKey);
        if (title) payload.title = title;
        // Its editor's skeleton stands where it opens until it does.
        const creation = beginCreation({ type: blueprintKey });
        const created = await actions
          .createWorkHere({
            blueprintKey,
            title: payload.title,
            summary: payload.summary,
            content: payload.content,
            parentId,
          })
          .catch((error: unknown) => {
            creation.cancel();
            throw error;
          });
        creation.land();
        reach("first_new");
        onOpenWork(created.artifactId);
      }),
    [actions, onOpenWork, run],
  );

  /* New opens the composer on the kind picked; the place stays where the
     reader stands, captured at the press so a later navigation cannot move it. */
  const [composing, setComposing] = useState<{ kind: BlueprintChoiceKey; parentId: string | null; place: string } | null>(null);
  const createWorkHere = useCallback(
    (blueprintKey: BlueprintChoiceKey) => {
      const parentId = inFolder ? currentParentId : floorId;
      const place =
        inFolder && currentParentId !== null && path?.node.nodeId === currentParentId
          ? path.node.name
          : scope?.label ?? "your Library";
      setComposing({ kind: blueprintKey, parentId, place });
    },
    [currentParentId, floorId, inFolder, path, scope],
  );
  askRef.current = { createWorkHere, createFolderHere, moveTo };

  /* A new folder is appended, which in a long folder means off-screen. */
  useEffect(() => {
    if (!renamingId) return;
    const index = rows.findIndex((row) => row.nodeId === renamingId);
    if (index === -1) return;
    const element = scrollRef.current;
    if (!element) return;
    const top = index * ROW_HEIGHT;
    if (
      top < element.scrollTop ||
      top + ROW_HEIGHT > element.scrollTop + element.clientHeight
    )
      element.scrollTop = Math.max(0, top - element.clientHeight / 2);
  }, [renamingId, rows]);

  const onScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const next = event.currentTarget.scrollTop;
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      setScrollTop(next);
    });
  }, []);
  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  /* Shelves draw work from across the Library, not only this listing's rows:
     a card chosen there is known by the card itself. */
  const shelfKnown = useRef(new Map<string, TreeNode>());
  const railRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const selectedNodes = useMemo(
    () =>
      [...selection.ids]
        .map((id) => rows.find((row) => row.nodeId === id) ?? shelfKnown.current.get(id))
        .filter((node): node is TreeNode => Boolean(node)),
    [rows, selection.ids],
  );
  /* The selection bar's close says Esc, wherever focus is: on the Overview the
     list that handles keys isn't there. A field, menu or dialog keeps its own Esc. */
  const selectionBarShown = selectedNodes.length > 1 && !menu && !movingTo && !selectionMode;
  useEffect(() => {
    if (!selectionBarShown) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [data-organizer-scroll]")) return;
      setSelection(EMPTY_SELECTION);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectionBarShown]);
  const shelfSelection = useMemo<ShelfSelection>(
    () => ({
      ids: selection.ids,
      known: shelfKnown.current,
      choose: (nodes, mode, nodeId) => {
        noteNodes(nodes);
        setSelection((current) => {
          if (mode === "clear" || !nodeId) return EMPTY_SELECTION;
          if (mode === "toggle") return selectRow(current, nodes, nodeId, "toggle");
          // The range runs in the shelf's own order, from the anchor to this card.
          const order = nodes.map((node) => node.nodeId);
          const from = current.anchorId ? order.indexOf(current.anchorId) : -1;
          const to = order.indexOf(nodeId);
          if (from < 0 || to < 0) return { ids: new Set([nodeId]), anchorId: nodeId, cursorId: nodeId };
          const [start, end] = from < to ? [from, to] : [to, from];
          return { ids: new Set(order.slice(start, end + 1)), anchorId: current.anchorId, cursorId: nodeId };
        });
      },
    }),
    [noteNodes, selection.ids],
  );
  /** A right-click on a shelf card: the whole choice when it is part of it, else that card alone. */
  const shelfMenu = (event: React.MouseEvent, node: TreeNode) => {
    noteNodes([node]);
    if (selection.ids.has(node.nodeId)) {
      setMenu({ x: event.clientX, y: event.clientY, nodeIds: [...selection.ids] });
      return;
    }
    // The menu is for this card alone; it does not pick the card, so nothing stays picked when the menu closes.
    setMenu({ x: event.clientX, y: event.clientY, nodeIds: [node.nodeId] });
  };
  /** Everything in view: the listing's rows, or every card the shelf has drawn. */
  const selectEverything = () => {
    if (!shelf) {
      setSelection(selectAll(rows));
      return;
    }
    const ids = [...document.querySelectorAll<HTMLElement>('[data-spectra-section="contents"] [data-shelf-select]')].map((element) => element.dataset.shelfSelect!);
    noteNodes(ids.map((id) => shelfKnown.current.get(id)).filter((node): node is TreeNode => Boolean(node)));
    setSelection({ ids: new Set(ids), anchorId: ids[0] ?? null, cursorId: ids.at(-1) ?? null });
  };

  const publishWorkSelection = useCallback(
    (next: typeof selection) => {
      const ids = selectedWorkSourceIds(next, rows);
      const wanted = new Set(ids);
      // Each pick's name, so work not loaded elsewhere still counts and reads right.
      const named = new Map(rows.flatMap((row) => (row.sourceId && wanted.has(row.sourceId) ? [[row.sourceId, row.name] as const] : [])));
      onSelectWork?.(ids, named);
    },
    [onSelectWork, rows],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (renamingId) return;
      // Shift+Tab from the list goes back to the rail, to the place you're in.
      if (event.key === "Tab" && event.shiftKey) {
        const stop = railRef.current?.querySelector<HTMLElement>('[data-rail-row][tabindex="0"]');
        if (stop) {
          event.preventDefault();
          stop.focus();
        }
        return;
      }
      const action = resolveKey(event.key, event, rows, selection);
      if (!action) return;
      event.preventDefault();
      if (action.type === "move")
        setSelection((current) => {
          const next = selectRow(
            current,
            rows,
            action.nodeId,
            action.extend ? "range" : "replace",
          );
          if (selectionMode) publishWorkSelection(next);
          return next;
        });
      else if (action.type === "selectAll") {
        const next = selectAll(rows);
        setSelection(next);
        publishWorkSelection(next);
      } else if (action.type === "clear") {
        setSelection(EMPTY_SELECTION);
        publishWorkSelection(EMPTY_SELECTION);
      } else if (action.type === "rename") setRenamingId(action.nodeId);
      else if (action.type === "trash") {
        /* In the Trash, Delete means delete forever — behind the same
           confirmation as the menu. Trashing again changed nothing and still
           announced "Moved to Trash." with an Undo that restored the items. */
        if (location.kind === "trash")
          requestPurge(rows.filter((row) => action.nodeIds.includes(row.nodeId)));
        else trashNodes(action.nodeIds);
      }
      else if (action.type === "leave") {
        if (!inFolder || currentParentId === null) return;
        navigate({
          kind: "folder",
          nodeId: path?.ancestors.at(-1)?.nodeId ?? null,
        });
      } else {
        const node = rows.find((row) => row.nodeId === action.nodeId);
        if (node) openNode(node);
      }
    },
    [
      inFolder,
      currentParentId,
      location.kind,
      navigate,
      openNode,
      path,
      renamingId,
      requestPurge,
      rows,
      selection,
      selectionMode,
      trashNodes,
      publishWorkSelection,
    ],
  );

  const rowCallbacks: RowCallbacks = useMemo(
    () => ({
      onPointerDown: (event, node) => {
        if (renamingId === node.nodeId) return;
        /* A drag of an unselected row drags that row; a drag of a selected one
           takes the whole selection with it. */
        const ids = selection.ids.has(node.nodeId)
          ? [...selection.ids]
          : [node.nodeId];
        const label = ids.length === 1 ? node.name : `${ids.length} items`;
        beginDrag(event, ids, label);
      },
      onClick: (event, node) => {
        if (consumeSuppressedClick()) {
          event.preventDefault();
          return;
        }
        if (opensOnPlainClick(event, selectionMode)) {
          openNode(node);
          return;
        }
        setSelection((current) => {
          const next = selectRow(
            current,
            rows,
            node.nodeId,
            pickIntent(event, selectionMode),
          );
          if (selectionMode) publishWorkSelection(next);
          return next;
        });
        if (renamingId && renamingId !== node.nodeId) setRenamingId(null);
      },
      onDoubleClick: (event, node) => {
        if (renamingId === node.nodeId) return;
        event.preventDefault();
        openNode(node);
      },
      onOpen: openNode,
      onContextMenu: (event, node) => {
        event.preventDefault();
        setSelection((current) =>
          current.ids.has(node.nodeId)
            ? current
            : selectRow(current, rows, node.nodeId, "replace"),
        );
        const ids = selection.ids.has(node.nodeId)
          ? [...selection.ids]
          : [node.nodeId];
        setMenu({ x: event.clientX, y: event.clientY, nodeIds: ids });
      },
      onMenuButton: (event, node) => {
        const rect = (
          event.currentTarget as HTMLElement
        ).getBoundingClientRect();
        setSelection((current) =>
          current.ids.has(node.nodeId)
            ? current
            : selectRow(current, rows, node.nodeId, "replace"),
        );
        setMenu({
          x: rect.left,
          y: rect.bottom,
          nodeIds: selection.ids.has(node.nodeId)
            ? [...selection.ids]
            : [node.nodeId],
        });
      },
      onTogglePin: (node) => {
        void run("The pin did not change.", () =>
          actions.setPinned(node.nodeId, !node.pinned),
        );
      },
      onCommitRename: (node, name) => {
        setRenamingId(null);
        if (!name || name === node.name) return;
        void run("The name did not change.", () =>
          actions.rename(node.nodeId, name),
        );
      },
      onCancelRename: () => setRenamingId(null),
    }),
    [
      actions,
      beginDrag,
      consumeSuppressedClick,
      openNode,
      publishWorkSelection,
      renamingId,
      rows,
      run,
      selection.ids,
      selectionMode,
    ],
  );

  const range = windowRange(scrollTop, viewportHeight, ROW_HEIGHT, rows.length);
  const visible = rows.slice(range.start, range.end);
  const nodeById = useCallback((nodeId: string) => rows.find((node) => node.nodeId === nodeId), [rows]);
  const peek = useRowPeek(nodeById, Boolean(drag) || selectionMode || renamingId !== null);
  const dropRingId =
    drag?.target?.type === "into" ? drag.target.highlightNodeId : undefined;
  const railDropId =
    drag?.target?.type === "into"
      ? (drag.target.parentId ?? "root")
      : undefined;

  const menuNodes = useMemo(
    () =>
      (menu?.nodeIds ?? [])
        .map((id) => nodesById.get(id))
        .filter((node): node is TreeNode => Boolean(node)),
    [menu, nodesById],
  );

  /* The path runs from the top of the Library, through the workspace the
     surface is in, to the open folder (LIBRARY.md, "The path"). */
  const crumbs = useMemo(() => {
    const steps = crumbSteps({
      path: path && inFolder && path.node.nodeId === currentParentId ? [...path.ancestors, path.node] : [],
      floor: scope ? { nodeId: scope.nodeId, label: scope.label } : null,
      onLeaveFloor: onLeaveScope ? () => onLeaveScope() : undefined,
    });
    const through = enteredThrough ? steps.findIndex((step) => step.nodeId === enteredThrough.nodeId) : -1;
    return through < 0 ? steps : [...enteredThrough!.steps, ...steps.slice(through)];
  }, [path, inFolder, currentParentId, scope, onLeaveScope, enteredThrough]);
  useEffect(() => {
    crumbsNow.current = crumbs;
  }, [crumbs]);
  // Into a folder the list slides in from the right; back out, from the left (01, "Moving around").
  useSubPageSlide(scrollRef, "library", location.kind === "folder" ? location.nodeId ?? "top" : location.kind, crumbs.length);

  /* Somewhere picked in the quick access pane, with the way down to it. A
     place in another workspace is that workspace's; one outside every
     workspace is the top's. */
  const goTo = useCallback(
    (next: OrganizerLocation, trail?: readonly TreeNode[]) => {
      if (next.kind !== "folder") return navigate(next);
      if (next.nodeId === null) return scope && onLeaveScope ? onLeaveScope() : navigate(next);
      const place = trail?.find((node) => node.kind === "workspace");
      if (!trail || place?.nodeId === floorId || (!scope && !(place?.workspace && onOpenWorkspace))) return navigate(next);
      const inside = next.nodeId === place?.nodeId ? undefined : next.nodeId;
      if (place?.workspace && onOpenWorkspace) onOpenWorkspace(place.workspace.workspaceId, inside);
      else onLeaveScope?.(next.nodeId);
    },
    [floorId, navigate, onLeaveScope, onOpenWorkspace, scope],
  );

  const rail = (
    <OrganizerRail
      location={location}
      expanded={expanded}
      dropNodeId={railDropId}
      floorId={null}
      picked={selection.ids}
      className="w-full border-0 bg-transparent"
      handlers={{
        onPick: (node, intent, order) => {
          setSelection((current) => {
            const next = intent === "range" ? pickRailRange(current, order, node.nodeId) : selectRow(current, [], node.nodeId, "toggle");
            // The bar names what it holds, so every folder picked here is known to it.
            for (const id of next.ids) {
              const known = id === node.nodeId ? node : seenRef.current.get(id);
              if (known && !shelfKnown.current.has(id)) shelfKnown.current.set(id, known);
            }
            return next;
          });
        },
        onClearPicks: () => setSelection(EMPTY_SELECTION),
        onLeave: () => scrollRef.current?.focus(),
        onNavigate: goTo,
        onToggle: (nodeId) =>
          setExpanded((current) => {
            const next = new Set(current);
            if (next.has(nodeId)) next.delete(nodeId);
            else next.add(nodeId);
            return next;
          }),
        onBeginDrag: (event, node) =>
          beginDrag(event, [node.nodeId], node.name),
        onContextMenu: (event, node) => {
          event.preventDefault();
          setMenu({
            x: event.clientX,
            y: event.clientY,
            nodeIds: [node.nodeId],
          });
        },
        onNodesSeen: noteNodes,
      }}
    />
  );

  return (
    <ShelfSelectionProvider value={shelfSelection}>
    <div
      className="relative flex h-full min-h-0 flex-1 flex-col bg-[var(--bg-primary)]"
      data-file-over={fileDrop.over ? "true" : undefined}
      {...fileDrop.handlers}
    >
      <IsolatedErrorBoundary>
        <ReplicaPresentationLoader onRows={setReplicaRows} />
      </IsolatedErrorBoundary>
      <LibrarySyncStrip />
      <AddSheet
        request={adding}
        onClose={() => setAdding(null)}
        onUpload={(file, parentNodeId) => onImportFile?.(file, parentNodeId, { quiet: true }) ?? Promise.resolve(null)}
        onShow={(place) => navigate({ kind: "folder", nodeId: place.nodeId })}
        onOpen={(target) => ("workId" in target ? onOpenWork(target.workId) : navigate({ kind: "folder", nodeId: target.nodeId }))}
      />
      <ArtifactComposer
        open={composing !== null}
        kind={composing?.kind ?? "document"}
        place={composing?.place ?? ""}
        onClose={() => setComposing(null)}
        onCreate={async (kind, title) => {
          const parentId = composing?.parentId ?? null;
          setComposing(null);
          await createWorkAt(kind, parentId, title || undefined);
        }}
        /* Recent, Favorites and Shared are ways of looking, not places:
           new work there starts at the top, and folders are made where they will stand. */
        onNewFolder={inFolder ? createFolderHere : undefined}
        onNewWorkspace={onNewWorkspace && inFolder ? (name) => onNewWorkspace(currentParentId, name) : undefined}
      />

      <header className="surface-bar shrink-0 border-b border-[var(--border-subtle)] px-4 py-2.5">
        {/* Two groups on one row, always: where the reader is, and what they
            can do there. As the row narrows (a work open beside it) the
            controls fold to their icons and search gives up width; nothing
            wraps to a second row (spectra-library.css, "The bar"). */}
        <div className="surface-bar-where">
          {/* The places open and close here, the way the chat's threads do. */}
          {showRail && !shelf ? (
            <IconButton icon="sidebar" label={paneOpen ? "Hide places" : "Show places"} aria-pressed={paneOpen} onClick={togglePane} />
          ) : null}
          {toolbarLead}
          {/* Shelf or List leads the bar, where a deep folder path can't push it along. */}
          {shelfable ? (
            <SurfaceViewSwitch
              view={shelf ? "shelf" : "list"}
              onChange={setView}
              views={VIEW_CHOICES}
            />
          ) : null}
          <nav
            aria-label="Location"
            className="flex min-w-0 items-center gap-0.5 overflow-x-auto text-ui"
          >
            {searching ? (
              <span className="truncate text-[var(--text-secondary)]">
                Results for{" "}
                <span className="font-medium text-[var(--text-primary)]">
                  {term.trim()}
                </span>
              </span>
            ) : showBreadcrumbs ? (
              <LibraryCrumbs
                steps={location.kind === "folder" ? crumbs : crumbs.slice(0, 1)}
                tail={location.kind === "quick" ? QUICK_LABELS[location.view] : location.kind === "trash" ? "Trash" : undefined}
                dropNodeId={drag?.target?.type === "into" ? drag.target.parentId : undefined}
                onNavigate={goTo}
              />
            ) : null}
          </nav>
        </div>

        <div className="surface-bar-tools">
          {location.kind === "trash" ? null : <SurfaceHiddenTypes hidden={hidden} onClear={() => setHidden([])} />}
          {/* One search, one filter, one create menu, for both views. */}
          <SurfaceSearch
            value={term}
            descriptionId={searching ? searchHelpId : undefined}
            onChange={setTerm}
            scopeLabel={floorLabel}
            className="surface-bar-search"
            onMoveToResults={() => {
              const first = rows[0];
              if (first) {
                setSelection(
                  selectRow(EMPTY_SELECTION, rows, first.nodeId, "replace"),
                );
              }
              scrollRef.current?.focus();
            }}
            onOpenFirstResult={() => {
              if (firstResult) openNode(firstResult);
            }}
          />

          {location.kind === "trash" ? null : (
          <SurfaceNewButton disabled={busy || hostBusy} onNew={() => createWorkHere("document")} />
          )}
          {location.kind === "trash" || !onImportFile ? null : (
            <SurfaceAddButton disabled={busy || hostBusy} importing={importing} onAdd={() => setAdding({ place: herePlace() })} />
          )}
          {location.kind === "trash" || !sourcesByKey.size ? null : (
            <SurfaceFromFilter value={fromFilter} onChange={setFromFilter} sources={[...sourcesByKey.values()]} />
          )}
          {location.kind === "trash" ? null : (
            <SurfaceShowMenu hidden={hidden} onChange={setHidden} threadsShown={threadsShown} onThreadsChange={setThreadsShown} />
          )}
          {onToggleSelect && location.kind !== "trash" ? (
            <SurfaceSelectToggle selecting={Boolean(selecting)} onToggle={onToggleSelect} />
          ) : null}
          {/* How the place is shown, narrowed and ordered: one menu, so the
              bar is where you are, search, New and Select. */}
          <SurfaceMoreMenu
            hidden={hidden}
            onHiddenChange={setHidden}
            sortKey={sortKey}
            direction={sortDirection}
            onSortKeyChange={setSortKey}
            onDirectionChange={setSortDirection}
            onEmptyTrash={location.kind === "trash" && rows.length > 0 ? () => requestPurge(rows, true) : undefined}
            onSelectAll={selectEverything}
          />
        </div>
      </header>

      {searching ? (
        <div
          id={searchHelpId}
          role="status"
          // With results there is nothing to say on screen: the ranked rows speak
          // for themselves, and the Enter hints stay for screen readers.
          // Only a search still running shows here; an empty result says so in the list itself.
          className={loading
            ? "flex shrink-0 flex-wrap gap-x-3 gap-y-1 border-b border-[var(--border-subtle)] px-4 py-2 text-caption text-[var(--text-secondary)]"
            : "sr-only"}
        >
          {loading || rows.length === 0 ? (
            <span>{loading ? "Searching titles…" : "No title matches in the loaded results."}</span>
          ) : null}
          {firstResult ? (
            <span>Enter in search opens “{firstResult.name}”.</span>
          ) : null}
          {firstResult && selectedSearchResult && selectedSearchResult.nodeId !== firstResult.nodeId ? (
            <span>Enter in results opens “{selectedSearchResult.name}”.</span>
          ) : null}
        </div>
      ) : null}

      <SyncQuestions onOpenSettings={setSyncSettingsFor} />
      <SyncSettingsDialog nodeId={syncSettingsFor} onClose={() => setSyncSettingsFor(null)} />
      {disconnectedHere && path ? (
        <DisconnectedFolderBanner
          nodeId={path.node.nodeId}
          name={path.node.name}
          source={disconnectedHere}
          onRemove={() => trashNodes([path.node.nodeId])}
        />
      ) : inFolder && currentParentId && !trashedHere && !searching && path?.node.kind === "folder" ? (
        <FolderOrigin key={currentParentId} nodeId={currentParentId} name={path.node.name} />
      ) : null}
      {trashedHere && !searching ? (
        <div className="library-trash-head" role="status">
          <p className="min-w-0 flex-1">
            “{trashedHere.name}” is in the Trash. Restore it to add work here or ask Spectra to.
          </p>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run("It stayed in the Trash.", async () => {
                await actions.restore([trashedHere.nodeId]);
                toast.success("Restored.");
              })
            }
          >
            Restore
          </Button>
        </div>
      ) : null}

      <div ref={bodyRef} className="library-body relative flex min-h-0 flex-1">

        {shelf && classFolder ? (
          <section className="spectra-composer-clearance min-w-0 flex-1 overflow-y-auto px-8 pt-6" data-spectra-section="contents">
            <ArrivingShelf folderId={classFolder.nodeId} />
            <ClassShelf
              key={classFolder.nodeId}
              folderId={classFolder.nodeId}
              workspaceId={classFolder.workspace?.workspaceId}
              name={classFolder.name}
              identity={classWorkspaceIdentity(classFolder, book)}
              providerClassId={book.idNamed(classFolder.name)}
              now={now}
              onOpen={openNode}
              onMenu={(event, node) => {
                event.preventDefault();
                // Shelves show work from across the Library, not only this listing's rows.
                shelfMenu(event, node);
              }}
              onCreate={() => void createWorkAt("document", classFolder.nodeId)}
              picking={picking}
            />
          </section>
        ) : shelf && atShelfRoot ? (
          <section className="spectra-composer-clearance min-w-0 flex-1 overflow-y-auto px-8 pt-6" data-spectra-section="contents">
            <ArrivingShelf folderId={null} />
            <LibraryShelf
              nodes={children.nodes}
              loading={loading}
              now={now}
              onOpen={openNode}
              onMenu={(event, node) => {
                event.preventDefault();
                // Shelves show work from across the Library, not only this listing's rows.
                shelfMenu(event, node);
              }}
              onNewWorkspace={onNewWorkspace ? () => onNewWorkspace(null) : undefined}
              picking={picking}
            />
          </section>
        ) : shelf && folderShelf ? (
          <section className="spectra-composer-clearance min-w-0 flex-1 overflow-y-auto px-8 pt-6" data-spectra-section="contents">
            <ArrivingShelf folderId={folderShelf.nodeId} />
            <FolderShelf
              key={folderShelf.nodeId}
              folderId={folderShelf.nodeId}
              workspaceId={folderShelf.kind === "workspace" ? folderShelf.workspace?.workspaceId : undefined}
              name={folderShelf.name}
              now={now}
              onOpen={openNode}
              onMenu={(event, node) => {
                event.preventDefault();
                shelfMenu(event, node);
              }}
              onCreate={() => void createWorkAt("document", folderShelf.nodeId)}
              picking={picking}
            />
          </section>
        ) : shelf ? (
          <section className="min-w-0 flex-1 px-8 pt-6" data-spectra-section="contents">
            <LibraryShelfSkeleton />
          </section>
        ) : (
          <>
          {showRail && paneOpen ? (
            <aside ref={railRef} className="library-quick-pane spectra-composer-clearance">
              {rail}
              <PanelResizer target={bodyRef} variable="--library-pane-width" storageKey="spectra.library.paneWidth" min={208} max={420} initial={256} label="Resize the list's side" />
            </aside>
          ) : null}
          <section
            className="@container/rows flex min-w-0 flex-1 flex-col"
            data-spectra-section="contents"
            // One press opens a row, so a habitual double press lands its second half on what opened: it never selects text there.
            onMouseDown={(event) => {
              if (event.detail > 1 && !(event.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) event.preventDefault();
            }}
          >
            {/* What others shared with the person leads the Shared view; their own shared artifacts list below. */}
            {location.kind === "quick" && location.view === "shared" && !searching ? <SharedWithMe onOpenWork={onOpenWork} /> : null}
            {location.kind === "trash" && !searching && rows.length > 0 ? (
              <div className="library-trash-head">
                <p className="min-w-0 flex-1">
                  Deleted things stay here for 30 days, then go for good. Restore puts each back where it was.
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    const nodeIds = rows.slice(0, 200).map((node) => node.nodeId);
                    void run("Those items stayed in the Trash.", async () => {
                      await actions.restore(nodeIds);
                      toast.success(nodeIds.length === 1 ? "Restored." : `Restored ${nodeIds.length} items.`);
                    });
                  }}
                >
                  Restore all
                </Button>
                <Button size="sm" variant="ghost" className="text-[var(--danger)]" disabled={busy} onClick={() => requestPurge(rows, true)}>
                  Empty Trash
                </Button>
              </div>
            ) : null}
            <div className="flex h-7 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 pr-3.5 text-micro font-semibold text-[var(--text-tertiary)]">
              <span className="w-[22px] shrink-0" />
              <ColumnLabel
                label="Name"
                className="min-w-0 flex-1"
                sorted={sortKey === "name" ? sortDirection : null}
                onClick={() =>
                  cycleSort(
                    "name",
                    sortKey,
                    sortDirection,
                    setSortKey,
                    setSortDirection,
                  )
                }
              />
              {flat ? (
                <span className="hidden w-[190px] shrink-0 @3xl/rows:block">
                  {location.kind === "trash" ? "Deleted from" : "Location"}
                </span>
              ) : null}
              {location.kind === "trash" ? null : <span className="hidden w-[150px] shrink-0 @2xl/rows:block">From</span>}
              <ColumnLabel
                label="Type"
                className="hidden w-[104px] shrink-0 @xl/rows:block"
                sorted={sortKey === "type" ? sortDirection : null}
                onClick={() =>
                  cycleSort(
                    "type",
                    sortKey,
                    sortDirection,
                    setSortKey,
                    setSortDirection,
                  )
                }
              />
              <ColumnLabel
                label={location.kind === "trash" ? "Deleted" : "Updated"}
                className="hidden w-[76px] shrink-0 justify-end text-right @lg/rows:flex"
                sorted={sortKey === "updated" ? sortDirection : null}
                onClick={() =>
                  cycleSort(
                    "updated",
                    sortKey,
                    sortDirection,
                    setSortKey,
                    setSortDirection,
                  )
                }
              />
              {location.kind === "trash" ? <span className="hidden w-[96px] shrink-0 text-right @lg/rows:block">Deletes on</span> : null}
              <span className="w-[52px] shrink-0" />
            </div>

            <div
              ref={scrollRef}
              data-organizer-scroll
              role="grid"
              aria-label="Library contents"
              aria-rowcount={rows.length}
              tabIndex={0}
              onScroll={onScroll}
              onKeyDown={onKeyDown}
              onClick={(event) => {
                if (event.target === event.currentTarget)
                  setSelection(EMPTY_SELECTION);
              }}
              onContextMenu={(event) => {
                if (!(event.target as HTMLElement).closest("[data-spectra-object]")) {
                  event.preventDefault();
                  setMenu({ x: event.clientX, y: event.clientY, nodeIds: [] });
                }
              }}
              data-drop-node={currentParentId ?? "root"}
              data-drop-kind={flat ? "none" : "surface"}
              data-file-target={!flat && fileDrop.over === (currentParentId ?? "root") ? "true" : undefined}
              data-life-receive={flat ? undefined : true}
              className={cn(
                /* The command composer floats over the bottom of every surface,
                 so the list keeps a lane beneath the last row rather than
                 hiding it. */
                "min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-1 outline-none",
                "focus-visible:shadow-[inset_0_0_0_2px_color-mix(in_oklab,var(--brand-primary)_30%,transparent)]",
                drag && "select-none",
              )}
            >
              {loading ? (
                <RowSkeleton />
              ) : rows.length === 0 && hasMore ? (
                <p role="status" className="px-2 py-6 text-body text-[var(--text-secondary)]">
                  Nothing here matches yet. Load more to keep looking.
                </p>
              ) : rows.length === 0 && arrivingHere.length ? null : rows.length === 0 ? (
                <EmptyState
                  location={location}
                  searching={searching}
                  term={term}
                  scopeLabel={floorLabel}
                  firstRun={
                    firstRun &&
                    location.kind === "folder" &&
                    location.nodeId === floorId
                  }
                  filtered={hidden.length > 0 && location.kind !== "trash"}
                  onNewFolder={() => createFolderHere()}
                  onClearFilter={() => setHidden([])}
                />
              ) : (
                <div
                  className="relative"
                  style={{ height: rows.length * ROW_HEIGHT }}
                  {...peek.handlers}
                >
                  {peek.card}
                  {visible.map((node, index) => (
                    <OrganizerRow
                      key={node.nodeId}
                      node={node}
                      top={(range.start + index) * ROW_HEIGHT}
                      selected={selection.ids.has(node.nodeId)}
                      active={isOpenWorkNode(node, activeWorkId)}
                      cursor={selection.cursorId === node.nodeId}
                      renaming={renamingId === node.nodeId}
                      dropRing={dropRingId === node.nodeId || fileDrop.over === node.nodeId}
                      insertion={
                        drag?.target?.type === "between" &&
                        drag.target.indicatorNodeId === node.nodeId
                          ? drag.target.edge
                          : null
                      }
                      inContext={
                        node.sourceId
                          ? (contextIds?.has(node.sourceId) ?? false)
                          : false
                      }
                      showLocation={flat}
                      sources={location.kind === "trash" ? undefined : sourcesByKey}
                      searchMatch={searching ? titleSearchMatch(node.name, term) : undefined}
                      picking={selectionMode}
                      now={now}
                      callbacks={rowCallbacks}
                      ink={
                        node.kind === "workspace"
                          ? ((isClassWorkspace(node) ? book.named(node.name)?.ink : undefined) ?? node.workspace?.color)
                          : undefined
                      }
                      syncCue={
                        moving.stoppedOf(node.nodeId)
                          ? { state: "needs-you", why: moving.stoppedOf(node.nodeId) }
                          : moving.labelOf(node.nodeId)
                          ? { state: "syncing", why: moving.labelOf(node.nodeId) }
                          : syncedRoots.get(node.nodeId) ??
                            (node.sourceId ? syncByWorkId.get(node.sourceId)?.cue : undefined)
                      }
                      synced={syncedRoots.has(node.nodeId)}
                      /* The From column names the source; in Trash, the glyph beside the name does. */
                      syncSource={location.kind !== "trash" ? undefined : syncedRoots.has(node.nodeId) ? "computer" : node.sourceId ? syncByWorkId.get(node.sourceId)?.source : undefined}
                    />
                  ))}
                </div>
              )}
              {loading ? null : <ArrivingRows names={arrivingHere} />}
            </div>

            {/* The footer stands above the island's band, so the island never covers the count or Load more. */}
            <footer className="library-list-foot flex h-8 shrink-0 items-center gap-3 border-t border-[var(--border-subtle)] px-4 text-micro text-[var(--text-tertiary)]">
              <span>
                {rows.length} {rows.length === 1 ? "item" : "items"}
                {hasMore ? "+" : ""}
              </span>
              {selection.ids.size > 0 ? (
                <span className="text-[var(--text-secondary)]">
                  {selection.ids.size} {selectionMode ? "picked" : "selected"}
                </span>
              ) : null}
              {hasMore ? (
                <button type="button" disabled={page.status === "LoadingMore"} onClick={() => page.loadMore(50)} className="rounded-control px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring-color)] disabled:opacity-50">
                  {page.status === "LoadingMore" ? "Loading…" : "Load more"}
                </button>
              ) : null}
              {inFolder && !searching && rows.length > 0 ? (
                <span className="ml-auto hidden @3xl/rows:block">
                  Drag to move, hold Alt to leave a reference, F2 to rename
                </span>
              ) : null}
            </footer>
          </section>
          </>
        )}
      </div>

      {menu ? (
        <NodeMenu
          menu={menu}
          nodes={menuNodes}
          location={location}
          canShare={Boolean(onShareWork)}
          syncedRoots={syncedRoots}
          onClose={() => setMenu(null)}
          onOpen={openNode}
          onRename={(nodeId) => setRenamingId(nodeId)}
          onTogglePin={(nodes) => {
            const pin = !nodes.every((node) => node.pinned);
            void run("The pin did not change.", async () => {
              for (const node of nodes)
                await actions.setPinned(node.nodeId, pin);
            });
          }}
          onTrash={trashNodes}
          onRestore={(nodeIds) =>
            void run("Those items stayed in the Trash.", async () => {
              await actions.restore(nodeIds);
              toast.success(
                nodeIds.length === 1
                  ? "Restored."
                  : `Restored ${nodeIds.length} items.`,
              );
            })
          }
          onPurge={(nodes) => requestPurge(nodes)}
          onShare={onShareWork}
          onSetShared={(nodes, shared) =>
            void run(shared ? "Those artifacts stayed private." : "Those artifacts stayed shared.", async () => {
              const result = await setWorksShared({ nodeIds: nodes.map((node) => node.nodeId as Id<"orgNodes">), shared });
              const done = result.changed === 1 ? "1 artifact" : `${result.changed} works`;
              if (result.changed) toast.success(shared ? `Shared ${done} with the workspace.` : `${done[0]!.toUpperCase()}${done.slice(1)} private again.`);
              if (result.skipped) toast.error(`${result.skipped} could not change: only your own artifacts in a workspace can be shared with it.`);
            })
          }
          onExport={(nodes) => setExporting(exportWorksOf(nodes))}
          onCopy={(nodes) =>
            void (async () => {
              for (const node of nodes)
                if (node.sourceId) await copyWorkHere(node.sourceId, { workspaceId: node.workspaceContextId, parentNodeId: node.parentId ?? "root" });
            })()
          }
          destinations={destinations}
          onMoveAsk={(nodes) => setMovingTo({ x: menu.x, y: menu.y, nodes })}
          onShowIn={(nodes, to) => void transfer.showIn(nodes, to)}
          onDuplicateTo={(nodes, to) => void transfer.duplicateTo(nodes, to)}
          onColour={(nodes) => setColouring({ x: menu.x, y: menu.y, nodes })}
          onNewFolder={() => createFolderHere()}
          onNewWork={createWorkHere}
          onAddHere={onImportFile ? (node) => setAdding({ place: { nodeId: node.nodeId, name: node.name }, fixedPlace: true }) : undefined}
          onSyncSettings={(node) => setSyncSettingsFor(node.nodeId)}
          onManageSource={(sourceKey) => router.push(connectionHref(sourceKey))}
          onKeepInSpectra={(node) =>
            void run(`${node.name} still syncs. Try again.`, async () => {
              await keepInSpectra({ nodeId: node.nodeId as Id<"orgNodes"> });
              toast.success(`${node.name} is now a Spectra folder. Its files stay here.`);
            })
          }
          onMakeWorkspace={(node) =>
            void run(`${node.name} is still a folder. Try again.`, async () => {
              await makeWorkspace({ nodeId: node.nodeId as Id<"orgNodes"> });
              toast.success(`${node.name} is now a workspace. Add people or a course from its settings.`, {
                action: { label: "Open", onClick: () => navigate({ kind: "folder", nodeId: node.nodeId }) },
              });
            })
          }
          onReveal={(node) => {
            setTerm("");
            navigate({ kind: "folder", nodeId: node.parentId });
            setSelection({
              ids: new Set([node.nodeId]),
              anchorId: node.nodeId,
              cursorId: node.nodeId,
            });
          }}
        />
      ) : null}

      {movingTo ? (
        <MoveToPicker
          at={movingTo}
          nodes={movingTo.nodes}
          onClose={() => setMovingTo(null)}
          onPick={(to) => {
            const nodes = movingTo.nodes;
            setMovingTo(null);
            void transfer.moveTo(nodes, to);
          }}
        />
      ) : null}

      {colouring ? (
        <NodeColouring
          at={colouring}
          nodes={colouring.nodes}
          onClose={() => setColouring(null)}
          onPick={(color) => {
            const nodes = colouring.nodes;
            setColouring(null);
            void run("The colour did not change.", async () => {
              await setNodeColor({ nodeIds: nodes.map((node) => node.nodeId as Id<"orgNodes">), color });
            });
          }}
        />
      ) : null}

      {drag ? <DragProxy drag={drag} /> : null}
      <PlacesDock dragging={Boolean(drag)} overId={railDropId} hereId={currentParentId} />
      {purgeConfirm ? (
        <TrashPurgeDialog
          open
          title={
            purgeConfirm.emptying
              ? "Empty the Trash?"
              : purgeConfirm.names.length === 1
                ? `Delete “${purgeConfirm.names[0]}” forever?`
                : `Delete ${purgeConfirm.names.length} items forever?`
          }
          detail={
            purgeConfirm.emptying
              ? "Everything here will be permanently removed. This cannot be undone."
              : "Folders include everything inside them. This cannot be undone."
          }
          busy={busy}
          onCancel={() => setPurgeConfirm(null)}
          onConfirm={confirmPurge}
        />
      ) : null}
      {exporting ? (
        <ExportDialog
          works={exporting}
          name={(inFolder && path?.node.nodeId === currentParentId ? path.node.name : null) ?? "Spectra export"}
          onClose={() => setExporting(null)}
        />
      ) : null}
      {selectionBarShown ? (
        <SelectionBar
          count={selectedNodes.length}
          inTrash={location.kind === "trash"}
          onSelectAll={selectEverything}
          onMove={(at) => setMovingTo({ ...at, nodes: selectedNodes })}
          onMenu={(at) => setMenu({ ...at, nodeIds: selectedNodes.map((node) => node.nodeId) })}
          onTrash={() => (location.kind === "trash" ? requestPurge(selectedNodes) : trashNodes(selectedNodes.map((node) => node.nodeId)))}
          onClear={() => setSelection(EMPTY_SELECTION)}
        />
      ) : null}
    </div>
    </ShelfSelectionProvider>
  );
}

/** The works among chosen items that Export can write, a reference standing for its work. */
function exportWorksOf(nodes: readonly TreeNode[]): ExportWork[] {
  return nodes.flatMap((node) => {
    const work = node.kind === "work" ? node : node.kind === "link" && node.target?.kind === "work" && node.target.available ? node.target : null;
    const artifactId = work?.sourceId;
    const kind = node.kind === "work" ? (node.source?.blueprintKey ?? node.typeKey) : node.target?.typeKey;
    return artifactId && kind ? [{ artifactId, title: work.name, kind }] : [];
  });
}

function cycleSort(
  key: SortKey,
  current: "manual" | SortKey,
  direction: SortDirection,
  setKey: (next: "manual" | SortKey) => void,
  setDirection: (next: SortDirection) => void,
) {
  if (current !== key) {
    setKey(key);
    setDirection(key === "updated" ? "desc" : "asc");
    return;
  }
  /* A third click on the same column returns to the reader's own arrangement,
     so a sort is never a one-way door. */
  if (direction === (key === "updated" ? "desc" : "asc"))
    setDirection(key === "updated" ? "asc" : "desc");
  else setKey("manual");
}

function ColumnLabel({
  label,
  className,
  sorted,
  onClick,
}: {
  label: string;
  className?: string;
  sorted: SortDirection | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-1 text-micro font-semibold transition-colors hover:text-[var(--text-secondary)]",
        sorted ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]",
        className,
      )}
    >
      {label}
      {sorted ? (
        <span aria-hidden className="text-micro">
          {sorted === "asc" ? "▲" : "▼"}
        </span>
      ) : null}
    </button>
  );
}

/** The folder, crumb or rail row that takes items for `parentId`, to send light into. */
function dropTarget(parentId: string | null) {
  if (typeof document === "undefined") return null;
  return document.querySelector(`[data-drop-node="${CSS.escape(parentId ?? "root")}"]`);
}

function NodeMenu({
  menu,
  nodes,
  location,
  canShare,
  syncedRoots,
  onClose,
  onOpen,
  onRename,
  onTogglePin,
  onTrash,
  onRestore,
  onPurge,
  onShare,
  onSetShared,
  onCopy,
  onExport,
  destinations,
  onMoveAsk,
  onShowIn,
  onDuplicateTo,
  onColour,
  onNewFolder,
  onNewWork,
  onReveal,
  onAddHere,
  onSyncSettings,
  onManageSource,
  onKeepInSpectra,
  onMakeWorkspace,
}: {
  menu: MenuState;
  nodes: TreeNode[];
  location: OrganizerLocation;
  canShare: boolean;
  /** Library folders that are a computer's synced folder. */
  syncedRoots: ReadonlyMap<string, unknown>;
  onClose: () => void;
  onOpen: (node: TreeNode) => void;
  onRename: (nodeId: string) => void;
  onTogglePin: (nodes: TreeNode[]) => void;
  onTrash: (nodeIds: string[]) => void;
  onRestore: (nodeIds: string[]) => void;
  onPurge: (nodes: TreeNode[]) => void;
  onShare?: (artifactId: string) => void;
  onSetShared: (nodes: TreeNode[], shared: boolean) => void;
  onCopy: (nodes: TreeNode[]) => void;
  /** Opens Export for the works among these. */
  onExport: (nodes: TreeNode[]) => void;
  /** The workspaces (and the Library outside them) things can be sent to. */
  destinations: readonly Destination[];
  /** Opens the picker of workspaces and folders to move these to. */
  onMoveAsk: (nodes: TreeNode[]) => void;
  onShowIn: (nodes: TreeNode[], to: Destination) => void;
  onDuplicateTo: (nodes: TreeNode[], to: Destination) => void;
  onColour: (nodes: TreeNode[]) => void;
  onNewFolder: () => void;
  onNewWork: (key: Parameters<typeof createDefaultArtifactPayload>[0]) => void;
  onReveal: (node: TreeNode) => void;
  onAddHere?: (node: TreeNode) => void;
  onSyncSettings?: (node: TreeNode) => void;
  onManageSource?: (sourceKey: string) => void;
  onKeepInSpectra?: (node: TreeNode) => void;
  onMakeWorkspace?: (node: TreeNode) => void;
}) {
  const single = nodes.length === 1 ? nodes[0] : null;
  const count = nodes.length;
  const inTrash = location.kind === "trash";
  const flat = location.kind !== "folder";
  const work = single?.kind === "work" ? single : null;
  // Works of yours inside a workspace: private to you until shared with its people.
  const sharable = count > 0 && nodes.every((node) => node.kind === "work" && node.workspaceContextId && node.source?.owned !== false);
  const allShared = sharable && nodes.every((node) => node.sharedWithWorkspace);
  const copyable = count > 0 && count <= 20 && nodes.every((node) => node.kind === "work" && node.sourceId);
  // Folders, works and references can go to another workspace; a workspace or thread cannot.
  const sendable = count > 0 && nodes.every((node) => node.kind === "folder" || node.kind === "work" || node.kind === "link");
  // A reference duplicates what it stands for.
  const duplicable = sendable && nodes.every((node) => {
    const kind = node.kind === "link" ? (node.target?.available ? node.target.kind : null) : node.kind;
    return kind === "folder" || (kind === "work" && node.source?.blueprintKey !== "planner_task" && Boolean(node.sourceId ?? node.target?.sourceId));
  });
  // Folders of your own take a colour; so does one workspace, as its settings would set it.
  const colourable = count > 0 && (nodes.every((node) => node.kind === "folder") || (single?.kind === "workspace" && Boolean(single.workspace)));
  // With only the Library itself to send to, the submenus would be empty, so they are left out.
  const elsewhere = destinations.length > 1;
  const isHere = (to: Destination) => nodes.every((node) => (node.workspaceContextId ?? null) === (to.workspaceId ?? null));
  const isFolder = single ? single.isContainer || single.target?.kind === "folder" : false;

  // The App Map says what this kind of thing's menu holds and in what order (01, "Object menus").
  const type = inTrash
    ? "trashed"
    : single?.kind === "workspace"
      ? "workspace"
      : count > 0 && nodes.every((node) => node.kind === "folder")
        ? single && syncedRoots.has(single.nodeId) ? "synced-folder" : "folder"
        : "artifact";
  const several = (one: string, many: string) => (count === 1 ? one : many.replace("#", String(count)));
  const blocks = menuBlocks<MenuBound>(type, (item) => {
    switch (item.id) {
      case "open":
        return single ? { glyph: isFolder ? ChevronRight : ArrowRight, label: isFolder ? "Open folder" : "Open", run: () => onOpen(single) } : null;
      case "reveal":
        return single && flat ? { glyph: Link2, label: item.label, run: () => onReveal(single) } : null;
      case "share":
        return work && canShare && work.source?.owned && work.sourceId ? { glyph: Share2, label: item.label, run: () => onShare?.(work.sourceId as string) } : null;
      case "rename":
        return single ? { glyph: Pencil, label: item.label, run: () => onRename(single.nodeId) } : null;
      case "add":
        return single && onAddHere ? { glyph: FolderPlus, label: item.label, run: () => onAddHere(single) } : null;
      case "sync-settings":
        return single && onSyncSettings ? { glyph: RotateCcw, label: item.label, run: () => onSyncSettings(single) } : null;
      case "manage-source":
        return single?.from && onManageSource ? { glyph: Link2, label: item.label, run: () => onManageSource(single.from!) } : null;
      case "keep-in-spectra":
        return single?.from?.startsWith("cloud:") && onKeepInSpectra ? { glyph: Lock, label: item.label, run: () => onKeepInSpectra(single) } : null;
      case "make-workspace":
        return single?.kind === "folder" && onMakeWorkspace ? { glyph: Columns3, label: item.label, run: () => onMakeWorkspace(single) } : null;
      case "move":
        return sendable ? { glyph: ArrowRight, label: item.label, run: () => onMoveAsk(nodes) } : null;
      case "also-show-in":
        return sendable && elsewhere ? { glyph: Link2, label: item.label, send: (to) => onShowIn(nodes, to) } : null;
      case "duplicate":
        return duplicable && elsewhere ? { glyph: Copy, label: item.label, send: (to) => onDuplicateTo(nodes, to) } : null;
      case "copy":
        return copyable ? { glyph: Copy, label: several("Make a copy", "Make # copies"), run: () => onCopy(nodes) } : null;
      case "export":
        return exportWorksOf(nodes).some((work) => exportable(work.kind)) ? { glyph: Download, label: count > 1 ? "Export…" : item.label, run: () => onExport(nodes) } : null;
      case "colour":
        return colourable ? { glyph: Palette, label: item.label, run: () => onColour(nodes) } : null;
      case "favorite":
        return count ? { glyph: Star, label: nodes.every((node) => node.pinned) ? "Remove from Favorites" : "Add to Favorites", run: () => onTogglePin(nodes) } : null;
      case "share-workspace":
        return sharable
          ? {
              glyph: allShared ? Lock : Users,
              label: allShared ? several("Make private", "Make # private") : several("Share with this place", "Share # with this place"),
              run: () => onSetShared(nodes, !allShared),
            }
          : null;
      case "delete":
        return count ? { glyph: Trash2, label: several("Move to Trash", "Move # items to Trash"), run: () => onTrash(nodes.map((node) => node.nodeId)) } : null;
      case "restore":
        return count ? { glyph: RotateCcw, label: several("Restore", "Restore # items"), run: () => onRestore(nodes.map((node) => node.nodeId)) } : null;
      case "delete-forever":
        return count ? { glyph: Trash2, label: several("Delete forever", "Delete # items forever"), run: () => onPurge(nodes) } : null;
      default:
        return null;
    }
  });

  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{
            position: "fixed",
            left: menu.x,
            top: menu.y,
            width: 0,
            height: 0,
          }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="w-[224px]"
        /* Same dock collision as the New composer: bottom rows / Whiteboard
           must paint above the live composer. */
        layer="composer-dock"
        collisionPadding={{ bottom: 16 }}
      >
        {nodes.length === 0 ? (
          <>
            <DropdownMenuItem onSelect={onNewFolder}>
              <FolderPlus className="size-3.5 text-[var(--text-tertiary)]" />
              New folder
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Create here</DropdownMenuLabel>
            {blueprintChoices.map((choice) => (
              <DropdownMenuItem
                key={choice.key}
                onSelect={() => onNewWork(choice.key)}
              >
                <choice.icon className="size-3.5 text-[var(--text-tertiary)]" />
                {choice.label}
              </DropdownMenuItem>
            ))}
          </>
        ) : (
          blocks.map((block, index) => (
            <Fragment key={block[0]!.item.id}>
              {index > 0 ? <DropdownMenuSeparator /> : null}
              {block.map(({ item, bound }) => {
                const Glyph = bound.glyph;
                const glyph = <Glyph className={item.danger ? "size-3.5" : "size-3.5 text-[var(--text-tertiary)]"} />;
                const send = bound.send;
                if (send)
                  return (
                    <DropdownMenuSub key={item.id}>
                      <DropdownMenuSubTrigger data-menu-item={item.id}>
                        {glyph}
                        {bound.label}
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="max-h-[320px] w-[220px] overflow-y-auto">
                        {destinations.map((to) => (
                          <DropdownMenuItem key={to.nodeId ?? "home"} disabled={isHere(to)} onSelect={() => send(to)}>
                            <span className="truncate">{to.name}</span>
                            {isHere(to) ? <span className="ml-auto text-micro text-[var(--text-tertiary)]">Here</span> : null}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  );
                return (
                  <DropdownMenuItem
                    key={item.id}
                    data-menu-item={item.id}
                    className={item.danger ? "text-[var(--danger)] data-[highlighted]:text-[var(--danger)]" : undefined}
                    onSelect={bound.run}
                  >
                    {glyph}
                    {bound.label}
                    {item.shortcut ? (
                      <span className="ml-auto text-micro text-[var(--text-tertiary)]">{item.shortcut}</span>
                    ) : null}
                  </DropdownMenuItem>
                );
              })}
            </Fragment>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What one of the App Map's menu items does here: a press, or a list of places to send to. */
type MenuBound = { glyph: typeof Copy; label: string; run?: () => void; send?: (to: Destination) => void };

/**
 * The colours a folder (or a workspace) can take, where its menu stood: the
 * palette's own, the person's own, any other from the mixer, or none.
 */
function NodeColouring({
  at,
  nodes,
  onClose,
  onPick,
}: {
  at: { x: number; y: number };
  nodes: TreeNode[];
  onClose: () => void;
  onPick: (color: string | null) => void;
}) {
  const workspace = nodes.length === 1 && nodes[0]?.kind === "workspace" ? nodes[0] : null;
  const shared = new Set(nodes.map((node) => (workspace ? workspaceInk(workspace.workspace?.color) : node.color) ?? ""));
  const value = shared.size === 1 ? [...shared][0] || null : undefined;
  return (
    <Popover open onOpenChange={(open) => (open ? undefined : onClose())}>
      <PopoverAnchor asChild>
        <span aria-hidden style={{ position: "fixed", left: at.x, top: at.y, width: 0, height: 0 }} />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="color-popover"
        // Opened from a menu that hands focus back as it closes: that is not leaving.
        onFocusOutside={(event) => event.preventDefault()}
        aria-label={workspace ? `Colour of ${workspace.name}` : nodes.length === 1 ? `Colour of ${nodes[0]?.name}` : `Colour of ${nodes.length} folders`}
      >
        <ColorPalette
          value={value}
          swatches={WORKSPACE_INKS.map(([ink]) => ink)}
          names={Object.fromEntries(WORKSPACE_INKS)}
          clearLabel={workspace ? undefined : "No colour"}
          onPick={onPick}
          onClear={() => onPick(null)}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The thing that follows the pointer. Portalled so no ancestor can clip it. */
function DragProxy({
  drag,
}: {
  drag: NonNullable<ReturnType<typeof useOrganizerDrag>["drag"]>;
}) {
  if (typeof document === "undefined") return null;
  const allowed = drag.target !== null;
  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed z-toast flex items-center gap-2 rounded-control border px-2.5 py-1.5 text-caption shadow-[var(--shadow-lg)]"
      style={{
        // Near the right edge it trails on the pointer's left, so it stays readable.
        ...(drag.x > window.innerWidth - 340 ? { right: window.innerWidth - drag.x + 12 } : { left: drag.x + 12 }),
        top: drag.y + 10,
        backgroundColor: "var(--bg-elevated)",
        borderColor: allowed ? "var(--brand-primary)" : "var(--border-default)",
        color: "var(--text-primary)",
        opacity: allowed ? 1 : 0.72,
      }}
    >
      {drag.mode === "reference" && drag.target?.type !== "beside" ? (
        <Link2 className="size-3.5 text-[var(--brand-primary)]" />
      ) : null}
      <span className="max-w-[220px] truncate font-medium">{drag.label}</span>
      <span className="text-[var(--text-tertiary)]">
        {drag.target?.type === "beside"
          ? "side by side"
          : drag.mode === "reference"
          ? "reference"
          : allowed
            ? "move"
            : (drag.reason ?? "")}
      </span>
    </div>,
    document.body,
  );
}

function RowSkeleton() {
  return (
    <div data-life-ghost className="flex flex-col gap-1 p-1" aria-hidden>
      {Array.from({ length: 10 }, (_, row) => (
        <div key={row} className="flex h-[30px] items-center gap-2">
          <div data-life-ghost-bar className="size-[22px] shrink-0 animate-pulse rounded-chip bg-[var(--bg-tertiary)]" />
          <div data-life-ghost-bar
            className="h-3 animate-pulse rounded-full bg-[var(--bg-tertiary)]"
            style={{ width: `${34 - (row % 4) * 6}%` }}
          />
        </div>
      ))}
    </div>
  );
}

function EmptyState({
  location,
  searching,
  term,
  scopeLabel,
  firstRun,
  filtered,
  onNewFolder,
  onClearFilter,
}: {
  location: OrganizerLocation;
  searching: boolean;
  term: string;
  scopeLabel: string;
  firstRun: boolean;
  filtered: boolean;
  onNewFolder: () => void;
  onClearFilter: () => void;
}) {
  const copy = searching
    ? {
        title: `Nothing matches “${term.trim()}”`,
        body: `Search looks at names inside ${scopeLabel}.`,
      }
    : filtered
      ? {
          title: "Nothing to show here",
          body: "Some types of work are hidden. Show everything to see what this folder holds.",
        }
      : location.kind === "trash"
        ? { title: "The Trash is empty", body: "Nothing has been thrown away." }
        : firstRun
          ? {
              title: "Start with one artifact",
              body: "Use New above to create a document, quiz, study deck, or another kind of artifact. Add folders when you want more structure.",
            }
          : location.kind === "quick"
            ? {
                recent: {
                  title: "Nothing opened yet",
                  body: "Artifacts you open will show up here, newest first.",
                },
                favorites: {
                  title: "No favorites yet",
                  body: "Star anything to keep it one click away.",
                },
                shared: {
                  title: "Nothing shared yet",
                  body: "When someone sends you something, it shows here, and so does what you share.",
                },
              }[location.view]
            : {
                title: "This folder is empty",
                body: "Make a folder, or start something new here.",
              };

  return (
    <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="text-subhead font-medium text-[var(--text-primary)]">
        {copy.title}
      </p>
      <p className="max-w-[380px] text-ui text-[var(--text-secondary)]">
        {copy.body}
      </p>
      {filtered ? (
        <button
          type="button"
          onClick={onClearFilter}
          className="mt-2 flex h-8 items-center gap-1.5 rounded-control border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-ui text-[var(--text-primary)]"
        >
          Show everything
        </button>
      ) : !searching && location.kind === "folder" ? (
        <button
          type="button"
          onClick={onNewFolder}
          className="mt-2 flex h-8 items-center gap-1.5 rounded-control border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-ui text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <FolderPlus className="size-3.5" />
          New folder
        </button>
      ) : null}
    </div>
  );
}
