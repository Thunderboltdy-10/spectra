"use client";

import { Icon } from "@/components/icons";
import { HelpButton } from "../onboarding/page-guide";
import { useSetupScene } from "../onboarding/setup-scene";
import { NewForYou } from "../onboarding/first-run-cards";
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
import { layerRoot } from "@/components/ui/layer-root";
import { useRouter, useSearchParams } from "next/navigation";
import { Pencil, SlidersHorizontal, RotateCcw, ChevronRight, Code2, Copy, Download, Ellipsis, FolderPlus, Layers, Plus, Link2, Lock, Minus, Palette, Share2, Star, Trash2, ArrowRight, Users } from "@/components/icons/glyph-icons";
import { ColorPalette } from "@/components/ui/color-picker";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { WORKSPACE_INKS, workspaceInk } from "./node-identity";
import { copyWorkHere } from "./shared-works";
import { VISUAL } from "../../../../shared/saved-visual";
import { CODE_AVAILABLE, projectHref } from "../code/projects/available";
import { projectFromVisual } from "../components/code/turn-into-project";
import { getSpectraArtifactForDeepLink } from "../data/api";
import { describeFailure } from "@/components/ui/truthful-state";
import { SharedWithMe, useSharedWithMeWork } from "../sharing/shared-with-me";
import { FoldersWithMe, OwnSharedFolder, PutByOthers, SharedFolderPage, WorksWithMe } from "../places/shared-folder";
import { useFoldersWithMe, usePlaceActions, useSharedFolder, useWorksWithMe } from "../places/use-places";
import { PlaceHere } from "../places/place-here";
import { connectionHref } from "../connections/model";
import { movedWords, placeNameOnPage, undoMove, useWorkspaceTransfer, type Destination } from "./workspace-transfer";
import { openShare } from "../components/share/share-anywhere";
import { MoveToPicker } from "./move-to-picker";
import { useFileDrop } from "./file-drop";
import { PlacesDock } from "./places-dock";
import { toast } from "@/components/ui/toast";
import { showRetryToast } from "@/components/ui/retry-toast";
import { useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { IsolatedErrorBoundary } from "@/components/global-error-boundary";
import { TrashPurgeDialog } from "../components/shell-dialogs";
import { RemovedWorks, useRemovedWorks, type RemovedWork } from "../work-units/removed-works";
import { cn } from "@/lib/utils";
import { useNow } from "@/hooks/use-now";
import { presentSync, replicaHasNativeLock } from "../bridge/status";
import { useProductOnline } from "../bridge/use-product-online";
import { FolderIssuesProvider, useLibraryBridge } from "../bridge/folder-issues";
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
  newArtifactPayload,
} from "../components/blueprint-choices";
import {
  useShelfFolders,
  useTreeActions,
  useTreeChildren,
  useTreeContainers,
  useTreePath,
  useTreeQuickView,
  useLibrarySearch,
  useTreeTrash,
  treeFailureMessage,
  type TreeNode,
} from "./tree-client";
import {
  EMPTY_SELECTION,
  pickIntent,
  isOpenWorkNode,
  opensOnPlainClick,
  filterRows,
  pruneSelection,
  resolveKey,
  selectAll,
  selectRow,
  sortRows,
  titleSearchMatch,
  windowRange,
  type ListOrder,
  type SortDirection,
  type SortKey,
} from "./tree-model";
import { useOrganizerDrag } from "./organizer-drag";
import { FolderSource } from "./folder-source";
import { useSearchBox } from "../library-index/use-search-box";
import { FROM_ANYWHERE, matchesFrom, FromChoices, SurfaceFromFilter, type FromFilter } from "./from-source";
import type { ConnectedSource } from "./connected-section";
import { useConnectedSources } from "./connected-section";
import { SyncQuestions, SyncSettingsDialog } from "../sync/sync-settings";
import { menuBlocks } from "../app-map";
import { type OrganizerLocation } from "./organizer-rail";
import { OrganizerRow, ROW_HEIGHT, type RowCallbacks } from "./organizer-row";
import { useRowPeek } from "./row-peek";
import { usePhone } from "../shell/phone";
import { useNarrowerThan } from "@/components/ui/use-narrower-than";
import { dropOnOpenPage } from "./open-page-drop";
import { embeddable } from "../components/use-add-reference";
import { spectraBus } from "../events";
import type { SpectraCommandOutcome } from "../events/contracts";
import { subscribeIdleSurfaceRefresh } from "../data/idle-surface";
import {
  SurfaceHiddenTypes,
  SurfaceMoreMenu,
  SurfaceAddButton,
  SurfaceMakeMenu,
  SurfaceNewButton,
  SurfaceSearch,
  SurfaceSelectToggle,
  SurfaceViewSwitch,
  SORT_LABELS,
  type BlueprintChoiceKey,
} from "./surface-chrome";
import { Columns3, LayoutGrid, Rows3 } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { beginCreation, sendInto } from "../life/use-life";
import { ClassShelf, classWorkspaceIdentity, isClassWorkspace } from "./class-shelf";
import { nameFolder } from "./new-folder";
import { useWorkspaceFrom } from "./make-workspace";
import { LibraryShelf, orderedPlaces, useComingUp } from "./library-shelf";
import { LibraryShelfSkeleton } from "./library-shelf-skeleton";
import { FolderShelf } from "./folder-shelf";
import { useShelfCount } from "./shelf-count";
import { ArrivingRows, ArrivingShelf, MovingFilesProvider, useMovingFiles, useMovingFilesHere } from "./moving-files";
import { useSubPageSlide } from "@/components/ui/sub-page";
import { artifactOf, putSideAway, useHoldSide, useSideDrive } from "./library-side";
import { sideNodes, takeLibraryView, toggleSideFolder, useLibrarySide } from "./library-side-store";
import { LibraryCrumbs, crumbSteps, type CrumbStep } from "./library-crumbs";
import { naturalDirection, useCardSize, useLibraryDirection, useLibraryOrder, useLibraryView } from "./library-view";
import { ViewShelf } from "./view-shelf";
import { entriesOf, placeSections, topSections, workSections, type ListEntry } from "./list-sections";
import { ListHeading, TaskRow, WorkRow } from "./list-section-rows";
import { useFoldedSections } from "./shelf-fold";
import { useShelvedWorks } from "../work-units/use-shelved-works";
import { continueWork, startWork } from "../work-units/open-work";
import type { WorkPicking } from "./library-note";
import { useClassBook } from "../school/use-class-book";
import { reach } from "../onboarding/first-run";
import { useSpectraPreferences } from "../settings/preference-store";
import { AddSheet } from "./add-sheet-part";
import type { AddSheetRequest, Place } from "./add-sheet";
import { useLibraryIndexCatchUp } from "../library-index/library-index";
import { ShelfSelectionProvider, type ShelfSelection } from "./shelf-selection";
import { onFolderSpring } from "./folder-spring";
import { boxTouches, usePickBox } from "./pick-box";
import { pickChange } from "../tray/pick";
import { addToTray, removeFromTray, trayHolds, trayItemOf, trayKey, useTray } from "../tray/tray-store";
import { useTrayRows } from "../tray/use-tray-rows";
import type { SetWork } from "../panes/library-sets";
import { AddToWorkMenu } from "../work-units/work-menu";
import { useWorkUnitActions, useWorkUnits } from "../work-units/use-work-units";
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
  /** Opens the workspace's own edit dialog: name, colour, engraving. */
  onEditWorkspace?: (workspaceId: string) => void;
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
  /** What only this place offers, beside the path in the bar, and as the first entries of its menu. */
  placeTools?: ReactNode;
  placeEntries?: ReactNode;
  /** Select is on: a plain press picks into the tray instead of opening. */
  selecting?: boolean;
  onToggleSelect?: () => void;
  selectionMode?: boolean;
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
const ONLY_LABELS = { works: "Works", workspaces: "Spaces" } as const;
const VIEW_CHOICES = [
  { key: "shelf", label: "Cards", icon: LayoutGrid },
  { key: "list", label: "List", icon: Rows3 },
] as const;

/** The columns' names over the list, held in sight as it scrolls. */
const COLUMNS_HEIGHT = 30;

/** What a quick view of the Library lists: never threads. */
const NO_WORKS: readonly RemovedWork[] = [];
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
  onImportFile,
  onNewWorkspace,
  importing = false,
  initialNodeId = null,
  scope = null,
  showBreadcrumbs = true,
  onLocationChange,
  folderId,
  onOpenWorkspace,
  onEditWorkspace,
  onLeaveScope,
  toolbarLead,
  placeTools,
  placeEntries,
  selecting,
  onToggleSelect,
  selectionMode = false,
  activeWorkId,
  busy: hostBusy = false,
  firstRun = false,
}: LibraryOrganizerProps) {
  const phone = usePhone();
  const barRef = useRef<HTMLElement>(null);
  /** With little room, cards or a list is chosen under More, so the place's name keeps its line. */
  const slimBar = useNarrowerThan(barRef, 540) || phone;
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
  const bridge = useLibraryBridge();
  const computerHere = !bridge?.checked || bridge.reachability === "connected";
  const syncByWorkId = useMemo(() => {
    const replicaPresentations = replicaRows;
    const map = new Map<string, { cue: SyncCue; source?: SyncSource }>();
    for (const row of replicaPresentations ?? []) {
      const presentation = presentSync({
        replicas: row.replicas,
        openConflictCount: row.openConflictCount,
        replicaPendingCount: row.pendingCount,
        online: productOnline,
        nativeBridgeAvailable: computerHere || !row.replicas.some((replica) => replica.kind === "local"),
      });
      map.set(row.workId, {
        cue: cueFromPresentation(presentation),
        ...(row.replicas.some((replica) => replica.kind === "local") ? { source: "computer" as const } : {}),
      });
    }
    return map;
  }, [computerHere, productOnline, replicaRows]);
  const actions = useTreeActions();
  const workUnits = useWorkUnitActions();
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
  /* What is picked is in the tray, wherever it was picked (tray/tray-store.ts);
     here only the row last touched is kept. The Trash, whose things can't go
     anywhere else, keeps its own choice in `ids`. */
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  const [foundId, setFoundId] = useState<string | null>(null);
  const inTrash = location.kind === "trash";
  const trayItems = useTray((state) => state.items);
  const { rows: trayRows } = useTrayRows();
  const held = useMemo(() => trayHolds(trayItems), [trayItems]);
  const trayNodeIds = useMemo(() => trayRows.flatMap(({ item, node }) => node?.nodeId ?? item.nodeId ?? []), [trayRows]);
  const isPicked = useCallback((node: TreeNode) => (inTrash ? selection.ids.has(node.nodeId) : held(node)), [held, inTrash, selection.ids]);
  /** A press with Ctrl or Shift, or any press while Select is on: into the tray or out of it. */
  const pick = useCallback(
    (order: readonly TreeNode[], nodeId: string, intent: "toggle" | "range") => {
      const known = new Map(order.map((node) => [node.nodeId, node]));
      const change = pickChange([...known.keys()], selectionNow.current, nodeId, intent, (id) => (known.has(id) ? trayHolds(useTray.getState().items)(known.get(id)!) : false));
      const items = (ids: string[]) => ids.flatMap((id) => (known.has(id) ? (trayItemOf(known.get(id)!) ?? []) : []));
      removeFromTray(items(change.remove).map((item) => item.key));
      addToTray(items(change.add));
      setSelection({ ...EMPTY_SELECTION, ...change.cursor });
    },
    [],
  );
  const selectionNow = useRef(selection);
  useEffect(() => void (selectionNow.current = selection));
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [syncSettingsFor, setSyncSettingsFor] = useState<string | null>(null);
  /** Kinds of work put out of sight, kept on this device; `only` when one is left. */
  const [hidden, setHidden] = useHiddenTypesSetting();
  /** The search box, and what it understood (library-index/understand.ts). */
  const box = useSearchBox(now);
  const { understood } = box;
  const [threadsShown, setThreadsShown] = useShowThreadsChoice();
  /** Narrowed to one source (From), for this visit only. */
  const [fromFilter, setFromFilter] = useState<FromFilter>(FROM_ANYWHERE);
  const only = onlyType(hidden);
  const [sortKey, setSortKey] = useLibraryOrder();
  const [sortDirection, setSortDirection] = useLibraryDirection();
  const order = useMemo(() => ({ key: sortKey, direction: sortDirection }), [sortKey, sortDirection]);
  const chooseOrder = useCallback((next: ListOrder) => {
    setSortKey(next);
    setSortDirection(naturalDirection(next));
  }, [setSortDirection, setSortKey]);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  /** What stands over the first row in the list's scroll: the title and the columns' names. */
  const [headHeight, setHeadHeight] = useState(0);
  const [menu, setMenu] = useState<MenuState | null>(null);
  // Folders being given a colour, and where the menu that asked for it stood.
  const [colouring, setColouring] = useState<{ x: number; y: number; nodes: TreeNode[] } | null>(null);
  // Things being moved with Move to…, and where the menu that asked stood.
  const [movingTo, setMovingTo] = useState<{ x: number; y: number; nodes: TreeNode[] } | null>(null);
  const [exporting, setExporting] = useState<ExportWork[] | null>(null);
  const setNodeColor = useMutation(api.orgTree.setColor);
  const seenReturned = useMutation(api.orgTree.seenReturned);
  const keepInSpectra = useMutation(api.sourceMounts.keepInSpectra);
  const workspaceFrom = useWorkspaceFrom();
  const transfer = useWorkspaceTransfer();
  // The workspaces a menu can send things to, read only while a menu is open.
  const topPlaces = useTreeContainers(null, Boolean(menu?.nodeIds.length));
  const destinations = useMemo<Destination[]>(
    () => [
      { nodeId: null, name: "Library" },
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
  const [cardSize, setCardSize] = useCardSize();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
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
  const seenRef = useRef(new Map<string, TreeNode>(sideNodes));

  const searchHelpId = useId();
  const searching = understood.narrow !== null || box.all.length >= 2;
  const inFolder = location.kind === "folder";
  /** One kind alone, picked in the side: every work, or every workspace. */
  const onlyWhat = location.kind === "only" ? location.what : null;
  /** A folder somebody else shared, on its own page. */
  const sharedPlace = location.kind === "shared" ? location : null;
  const atTop = inFolder && location.nodeId === null;
  const bySections = !searching && sortKey === "sections" && location.kind !== "trash";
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
  // Setup shows what Add is with the sheet itself, and puts it away when it moves on (08).
  const { rehearsal, library: shownFor } = useSetupScene();
  useEffect(() => {
    if (!rehearsal) return;
    setAdding({ place: herePlaceRef.current() });
    return () => setAdding(null);
  }, [rehearsal]);
  const currentParentRef = useRef(currentParentId);
  currentParentRef.current = currentParentId;

  /* Asked for by address (Ctrl+K, a link): `?view=trash` opens a view,
     `?new=document` starts one, `?add=<source>` opens the Add sheet there,
     `?folder=<nodeId>` opens a folder.
     Each is done once, then dropped from the address so Back and a reload
     land on the Library itself. */
  const searchParams = useSearchParams();
  const asked = scope ? null : (["view", "new", "add", "source", "folder", "shared"] as const).find((key) => searchParams.get(key));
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
    } else if (asked === "shared") {
      // A folder somebody shared, from its invitation or a link.
      askRef.current.moveTo({ kind: "shared", folderId: askedValue, name: "" });
    } else if (asked === "view") {
      if (askedValue === "trash") askRef.current.moveTo({ kind: "trash" });
      else if (askedValue === "works" || askedValue === "workspaces") askRef.current.moveTo({ kind: "only", what: askedValue });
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
    enabled: (inFolder || onlyWhat === "workspaces") && !searching && !nestedShelf,
    // In sections the places come first, in their own order, then the work, newest first.
    sortKey: sortKey !== "sections" ? sortKey : currentParentId === null ? "manual" : "updated",
    direction: sortKey === "sections" && currentParentId !== null ? "desc" : sortDirection,
    withoutThreads: !threadsShown,
    withoutType: sortKey === "sections" && currentParentId !== null ? "folder" : undefined,
  });
  const listed = view === "list" || renamingId !== null;
  const folders = useShelfFolders(currentParentId ?? "", bySections && inFolder && currentParentId !== null && listed);
  const recent = useTreeQuickView(bySections && atTop && listed ? "recent" : null, ["work"]);
  const units = useWorkUnits();
  const { going, completed } = useShelvedWorks(units, false);
  const comingUp = useComingUp(now, bySections && atTop && listed);
  const folded = useFoldedSections();
  /* Threads are kept out of the list until the reader ticks "Show threads"; search reaches them either way. */
  const search = useLibrarySearch(understood, floorId, only ?? undefined);
  const quick = useTreeQuickView(
    !searching && location.kind === "quick" ? location.view : null,
    PLACES_AND_WORK,
    floorId,
    only ?? undefined,
  );
  const trash = useTreeTrash(!searching && location.kind === "trash");
  const removedWorks = useRemovedWorks(!searching && location.kind === "trash") ?? NO_WORKS;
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
        ? trash.nodes
        : children.nodes;
  const topPage = bySections && atTop && listed;
  const page = searching ? search : location.kind === "quick" ? quick : location.kind === "trash" ? trash : topPage ? recent : children;
  const paginated = onlyWhat !== "works" || searching;
  const loading =
    !searching && onlyWhat === "works"
      ? units === undefined
      : source === null ||
        (paginated && page.status === "LoadingFirstPage") ||
        (topPage && children.status === "LoadingFirstPage") ||
        (bySections && inFolder && currentParentId !== null && listed && folders.isLoading);
  // The top holds only places and the odd loose thing: all of it is read, so its sections are whole.
  const { status: topStatus, loadMore: loadMoreTop } = children;
  useEffect(() => {
    if ((topPage || onlyWhat === "workspaces") && topStatus === "CanLoadMore") loadMoreTop(100);
  }, [topPage, onlyWhat, topStatus, loadMoreTop]);
  const hasMore = paginated && (page.status === "CanLoadMore" || page.status === "LoadingMore");

  const sharedWithMe = useSharedWithMeWork(location.kind === "quick" && location.view === "shared" && !searching);
  const onShared = location.kind === "quick" && location.view === "shared" && !searching;
  const foldersWithMe = useFoldersWithMe(onShared);
  const worksWithMe = useWorksWithMe(onShared);
  // A search that was understood already left out what is hidden, but for the kinds it asked for by name.
  const narrowedSearch = searching && understood.narrow !== null;
  // A work isn't a thing in the list, so the one that was named stands above what is in it.
  const namedWork = understood.parts.find((part) => part.kind === "work");
  const foundWork = namedWork?.kind === "work" && namedWork.workIds.length === 1 ? { id: namedWork.workIds[0]!, label: namedWork.label } : null;
  const plainRows = useMemo(() => {
    const typed = narrowedSearch ? (source ?? []) : filterRows(source ?? [], location.kind === "trash" ? [] : hidden, flat && location.kind !== "trash" ? (only ?? "all") : "all");
    const from = fromFilter === FROM_ANYWHERE ? typed : typed.filter((node) => matchesFrom(node, fromFilter));
    // What others shared stands above the list in Shared, so the list keeps what the person shares.
    const base = sharedWithMe.size ? from.filter((node) => !(node.target?.sourceId ?? node.sourceId) || !sharedWithMe.has(String(node.target?.sourceId ?? node.sourceId))) : from;
    if (!flat || sortKey === "manual" || sortKey === "sections") return base;
    return sortRows(base, sortKey, sortDirection);
  }, [source, hidden, only, sortKey, sortDirection, flat, location.kind, fromFilter, sharedWithMe, narrowedSearch]);
  // Workspaces keep one order, whichever way the Library is drawn.
  const workspaceOrder = useSpectraPreferences().preferences.appearance.workspaceOrder;
  const workspaceRows = useMemo(() => orderedPlaces(plainRows, book, workspaceOrder).map((place) => place.node), [book, plainRows, workspaceOrder]);
  /* The list's rows under the headings Cards has; null where it is one plain list. */
  const sections = useMemo(() => {
    if (!bySections || loading) return null;
    const narrowed = fromFilter !== FROM_ANYWHERE;
    const keep = (nodes: readonly TreeNode[]) => filterRows(nodes, hidden).filter((node) => !narrowed || matchesFrom(node, fromFilter));
    const works = !narrowed && !only;
    if (onlyWhat === "works") return workSections(going, completed);
    if (atTop)
      return topSections({
        top: plainRows,
        workspaces: workspaceRows,
        recent: keep(recent.nodes).filter((node) => node.source?.blueprintKey !== "planner_task"),
        units: works ? going : [],
        completed: works ? completed : [],
        tasks: narrowed || hidden.includes("planner_task") ? [] : comingUp,
        now,
      });
    if (inFolder) return placeSections({ folders: keep(folders.nodes), contents: plainRows, units: scope && works ? going : [], now });
    if (location.kind === "quick" && location.view === "recent") return placeSections({ folders: [], contents: plainRows, units: [], now });
    return null;
  }, [atTop, workspaceRows, bySections, comingUp, completed, folders.nodes, fromFilter, going, hidden, only, inFolder, loading, location, now, onlyWhat, plainRows, recent.nodes, scope]);
  const entries = useMemo<ListEntry[]>(() => (sections ? entriesOf(sections, folded) : onlyWhat === "works" ? [] : (onlyWhat === "workspaces" ? (sortKey === "sections" ? workspaceRows : plainRows.filter((node) => node.kind === "workspace" && node.workspace?.status !== "archived")) : plainRows).map((node) => ({ kind: "node", key: node.nodeId, node }))), [folded, onlyWhat, plainRows, sections, sortKey, workspaceRows]);
  // What can be picked, moved and stepped through: the artifacts and places in sight, in the order they stand.
  const rows = useMemo(() => entries.flatMap((entry) => (entry.kind === "node" ? [entry.node] : [])), [entries]);

  /* Files from the computer land in the folder or place they are let go on. */
  const fileDrop = useFileDrop({
    here: inFolder && !searching ? currentParentId : undefined,
    nameOf: (nodeId) =>
      nodeId === null ? "General" : seenRef.current.get(nodeId)?.name ?? (nodeId === currentParentId ? crumbsNow.current.at(-1)?.label : undefined) ?? "the folder",
    upload: onImportFile ? (file, parentNodeId) => onImportFile(file, parentNodeId, { quiet: true }) : undefined,
    makeFolder: async (name, parentNodeId) => (await actionsRef.current.createFolder(name, parentNodeId)).nodeId,
    onOpen: (nodeId) => navigate({ kind: "folder", nodeId }),
  });

  /* The folder on screen is a synced folder whose account is gone. */
  const hereRoot = inFolder && currentParentId ? connected?.syncedRoots.find((root) => root.nodeId === currentParentId) : undefined;
  const disconnectedHere = hereRoot?.state === "no-access" && path?.node.nodeId === currentParentId ? sourcesByKey.get(hereRoot.sourceKey) : undefined;

  /* A quick view filters as it reads (Shared keeps only shared things; the Trash by where from), so a
     page can come back short. Keep reading until the view has enough to show
     or the Library has nothing more, instead of asking for Load more. */
  const autoLoads = useRef(0);
  const quickKey = location.kind === "quick" ? location.view : location.kind === "trash" ? "trash" : null;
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
  const shelfable = !inTrash && !searching && !sharedPlace;
  // Shelf cards have no name field. Use the existing row editor during a
  // rename, then return to the reader's chosen view without changing it.
  const shelf = shelfable && view === "shelf" && renamingId === null;
  const shelfRef = useRef(shelf);
  useEffect(() => void (shelfRef.current = shelf), [shelf]);

  const picking = useMemo<WorkPicking | undefined>(
    () =>
      selectionMode
        ? {
            has: held,
            toggle: (node) => pick([node], node.nodeId, "toggle"),
            hasWork: (workId) => trayItems.some((item) => item.key === trayKey("artifact", workId)),
            toggleWork: (workId, meta) => {
              const key = trayKey("artifact", workId);
              if (trayItems.some((item) => item.key === key)) removeFromTray([key]);
              else addToTray([{ key, kind: "artifact", id: workId, ...meta }]);
            },
          }
        : undefined,
    [held, pick, selectionMode, trayItems],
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
  // What was picked elsewhere can be dragged and moved from here too.
  useEffect(() => noteNodes(trayRows.flatMap(({ node }) => (node ? [node] : []))), [noteNodes, trayRows]);

  /* Ordinary scrolling loads the next page as the reader approaches the end, also
     where rows are drawn while Cards is chosen (the Trash, a search). */
  const { status: pageStatus, loadMore: loadMorePage } = page;
  useEffect(() => {
    if (!paginated || shelf || entries.length === 0) return;
    if (pageStatus !== "CanLoadMore") return;
    const remaining = headHeight + entries.length * ROW_HEIGHT - scrollTop - viewportHeight;
    if (remaining >= ROW_HEIGHT * 12) return;
    // Convex guards loadMore once per cursor. Row count is not a cursor:
    // filtered pages can legitimately return zero additional visible rows.
    loadMorePage(50);
  }, [
    paginated,
    pageStatus,
    loadMorePage,
    shelf,
    headHeight,
    entries.length,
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

  useEffect(() => {
    setSelection((current) => pruneSelection(current, rows));
  }, [rows]);

  const measure = useCallback(() => {
    const element = scrollRef.current;
    if (element) setViewportHeight(element.clientHeight);
    setHeadHeight((headRef.current?.offsetHeight ?? 0) + COLUMNS_HEIGHT);
  }, []);
  useEffect(() => {
    measure();
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (headRef.current) observer.observe(headRef.current);
    return () => observer.disconnect();
  }, [measure, shelf]);

  const moveTo = useCallback((next: OrganizerLocation) => {
    setLocation(next);
    setSelection(EMPTY_SELECTION);
    setFoundId(null);
    setRenamingId(null);
    setScrollTop(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, []);
  const askedFolderRef = useRef(folderId);
  // A view pressed in the side of a work or an artifact opens as this list comes in.
  useEffect(() => {
    const view = scope ? null : takeLibraryView();
    if (!view) return;
    askedFolderRef.current = null;
    moveTo(view);
  }, [moveTo, scope]);
  // Setup says what of the Library it is talking about.
  useEffect(() => {
    if (!shownFor || scope) return;
    askedFolderRef.current = null;
    moveTo(shownFor === "works" ? { kind: "only", what: "works" } : { kind: "folder", nodeId: null });
  }, [moveTo, scope, shownFor]);
  const navigate = useCallback(
    (next: OrganizerLocation) => {
      // The Trash is the whole Library's: inside a place it opens at the
      // Library itself, under its own header rather than the place's.
      if (scope && next.kind === "trash") {
        router.push("/library?view=trash");
        return;
      }
      moveTo(next);
      const from = location.kind === "folder" ? location.nodeId : undefined;
      if (next.kind === "folder") onLocationChange?.(next.nodeId, from);
      else if (!scope && from) {
        // Works, Recent and the rest look across everything, so the folder is left; Back returns to it.
        askedFolderRef.current = null;
        onLocationChange?.(null, from);
      }
    },
    [location, moveTo, onLocationChange, router, scope],
  );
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
      const destination = () => (parentId ? (nodesById.get(parentId)?.name ?? placeNameOnPage(parentId)) : floorLabel);
      const named = destination();
      void run("That move did not go through.", async () => {
        const result = await actions.move(nodeIds, parentId, neighbours);
        // "Add A to B" (LIFE.md, send): the folder that took it in pulses.
        if (!neighbours) sendInto(dropTarget(parentId));
        if (!neighbours)
          toast.success(movedWords(nodeIds.map((nodeId) => ({ name: nodesById.get(nodeId)?.name ?? "That item" })), named ?? destination()), {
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
    onOpenPage: (nodeIds, drop, at) => {
      const works = nodeIds.flatMap((id) => {
        const node = nodesById.get(id);
        return node?.sourceId ? [{ id: node.sourceId as string, title: node.name, ...(node.typeKey ? { type: node.typeKey } : {}) }] : [];
      });
      dropOnOpenPage(drop, works, at);
    },
    onWork: (nodeIds, unit) => {
      const works = nodeIds.flatMap((id) => {
        const node = nodesById.get(id);
        return node?.kind === "work" && node.sourceId ? [{ id: node.sourceId as string, title: node.name, ...(node.typeKey ? { type: node.typeKey } : {}) }] : [];
      });
      if (works.length) void workUnits.add(unit, works);
      else toast.message("A work holds artifacts, not folders or threads.");
    },
    onWorkspace: (nodeIds) => void workspaceFrom(nodeIds),
    onTray: (nodeIds) => void addToTray(nodeIds.flatMap((id) => (nodesById.has(id) ? (trayItemOf(nodesById.get(id)!) ?? []) : []))),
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
    void run(emptying ? "Some items stayed in the Trash." : "Those items stayed in the Trash.", async () => {
      await (emptying ? actions.emptyTrash() : actions.purge(nodeIds));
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
      if (!name) (shelfRef.current ? nameFolder : setRenamingId)(created.nodeId);
      setSelection({ ids: new Set(), anchorId: created.nodeId, cursorId: created.nodeId });
      setFoundId(created.nodeId);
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
        // Its editor's skeleton stands where it opens until it does.
        // A code project is worked on in its chat, on the Code page.
        const inCode = CODE_AVAILABLE && blueprintKey === "code";
        const creation = inCode ? null : beginCreation({ type: blueprintKey });
        const created = await newArtifactPayload(blueprintKey)
          .then((payload) =>
            actions.createWorkHere({
              blueprintKey,
              title: title || payload.title,
              summary: payload.summary,
              content: payload.content,
              parentId,
            }),
          )
          .catch((error: unknown) => {
            creation?.cancel();
            throw error;
          });
        creation?.land();
        reach("first_new");
        if (inCode) router.push(projectHref(String(created.artifactId)));
        else onOpenWork(created.artifactId);
      }),
    [actions, onOpenWork, router, run],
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
    const index = entries.findIndex((entry) => entry.kind === "node" && entry.node.nodeId === renamingId);
    if (index === -1) return;
    const element = scrollRef.current;
    if (!element) return;
    const top = headHeight + index * ROW_HEIGHT;
    if (
      top - COLUMNS_HEIGHT < element.scrollTop ||
      top + ROW_HEIGHT > element.scrollTop + element.clientHeight
    )
      element.scrollTop = Math.max(0, top - element.clientHeight / 2);
  }, [entries, headHeight, renamingId]);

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
     a card picked there is known by the card itself. */
  const shelfKnown = useRef(new Map<string, TreeNode>());
  const bodyRef = useRef<HTMLDivElement>(null);
  const selectedNodes = useMemo(() => rows.filter((row) => selection.ids.has(row.nodeId)), [rows, selection.ids]);
  /* The Trash's selection bar says Esc, wherever focus is. A field, menu or dialog keeps its own Esc. */
  const selectionBarShown = inTrash && selectedNodes.length > 1 && !menu;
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
      has: held,
      foundId,
      known: shelfKnown.current,
      choose: (order, mode, nodeId) => {
        noteNodes(order);
        pick(order, nodeId, mode);
      },
    }),
    [foundId, held, noteNodes, pick],
  );
  /** The menu for one thing, or the tray's own when it is one of several picked. */
  const openMenu = useCallback(
    (at: { x: number; y: number }, node: TreeNode) => {
      if (inTrash && selection.ids.has(node.nodeId)) setMenu({ ...at, nodeIds: [...selection.ids] });
      else if (!inTrash && held(node) && useTray.getState().items.length > 1) useTray.setState({ menuAt: at });
      else setMenu({ ...at, nodeIds: [node.nodeId] });
    },
    [held, inTrash, selection.ids],
  );
  const shelfMenu = (event: React.MouseEvent, node: TreeNode) => {
    noteNodes([node]);
    openMenu({ x: event.clientX, y: event.clientY }, node);
  };
  /** Everything in view: the listing's rows, or every card the shelf has drawn. */
  const selectEverything = () => {
    if (inTrash) {
      setSelection(selectAll(rows));
      return;
    }
    const shown = shelf
      ? [...document.querySelectorAll<HTMLElement>('[data-spectra-section="contents"] [data-shelf-select]')].flatMap((element) => shelfKnown.current.get(element.dataset.shelfSelect!) ?? [])
      : rows;
    noteNodes(shown);
    addToTray(shown.map(trayItemOf));
  };
  const pickIds = (ids: string[]) => {
    const nodes = ids.flatMap((id) => shelfKnown.current.get(id) ?? seenRef.current.get(id) ?? []);
    noteNodes(nodes);
    addToTray(nodes.map(trayItemOf));
  };
  const shelfCards = () => [...document.querySelectorAll<HTMLElement>('[data-spectra-section="contents"] [data-shelf-select]')];
  const shelfBox = usePickBox({
    scroller: (event) => event.currentTarget,
    within: (box) => shelfCards().filter((card) => boxTouches(box, card)).map((card) => card.dataset.shelfSelect!),
    find: (id) => document.querySelector(`[data-shelf-select="${CSS.escape(id)}"]`),
    onPick: pickIds,
  });
  // Only the rows in sight are drawn, so a box over the list counts them by height.
  const listBox = usePickBox({
    scroller: () => (inTrash ? null : scrollRef.current),
    within: (box) => {
      const list = scrollRef.current?.querySelector("[data-organizer-rows]")?.getBoundingClientRect();
      if (!list || box.right < list.left || box.left > list.right) return [];
      return entries.slice(Math.max(0, Math.floor((box.top - list.top) / ROW_HEIGHT)), Math.max(0, Math.ceil((box.bottom - list.top) / ROW_HEIGHT))).flatMap((entry) => (entry.kind === "node" ? [entry.node.nodeId] : []));
    },
    find: (id) => scrollRef.current?.querySelector(`[role="row"][data-drop-node="${CSS.escape(id)}"]`) ?? null,
    onPick: pickIds,
  });
  /** What a drag of this takes: everything picked when it is one of them, else itself. */
  const dragOf = useCallback(
    (node: TreeNode): [string[], string] => {
      const ids = !isPicked(node) ? [node.nodeId] : inTrash ? [...selection.ids] : [...new Set([node.nodeId, ...trayNodeIds])];
      return [ids, ids.length === 1 ? node.name : `${ids.length} items`];
    },
    [inTrash, isPicked, selection.ids, trayNodeIds],
  );
  useEffect(() => onFolderSpring((nodeId) => navigate({ kind: "folder", nodeId })), [navigate]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (renamingId) return;
      // Shift+Tab from the list goes back to the rail, to the place you're in.
      if (event.key === "Tab" && event.shiftKey) {
        const stop = useLibrarySide.getState().slot?.querySelector<HTMLElement>('[data-rail-row][tabindex="0"]');
        if (stop) {
          event.preventDefault();
          stop.focus();
        }
        return;
      }
      // Space on a row's own button presses that button.
      if (event.key === " " && (event.target as HTMLElement).closest("button, a")) return;
      const action = resolveKey(event.key, event, rows, selection);
      if (!action || (action.type === "clear" && !inTrash)) return;
      event.preventDefault();
      if (action.type === "move") {
        if (inTrash) setSelection((current) => selectRow(current, rows, action.nodeId, action.extend ? "range" : "replace"));
        else if (action.extend) {
          // From a row just moved to, Shift picks that row as well.
          const from = selectionNow.current;
          selectionNow.current = { ...from, anchorId: from.anchorId ?? from.cursorId };
          pick(rows, action.nodeId, "range");
        } else setSelection({ ids: new Set(), anchorId: action.nodeId, cursorId: action.nodeId });
      } else if (action.type === "selectAll") {
        if (inTrash) setSelection(selectAll(rows));
        else addToTray(rows.map(trayItemOf));
      } else if (action.type === "pick") {
        if (inTrash) setSelection((current) => selectRow(current, rows, action.nodeId, "toggle"));
        else pick(rows, action.nodeId, "toggle");
      } else if (action.type === "clear") {
        setSelection(EMPTY_SELECTION);
      } else if (action.type === "rename") setRenamingId(action.nodeId);
      else if (action.type === "trash") {
        /* In the Trash, Delete means delete forever — behind the same
           confirmation as the menu. Trashing again changed nothing and still
           announced "Moved to Trash." with an Undo that restored the items. */
        if (location.kind === "trash")
          requestPurge(rows.filter((row) => action.nodeIds.includes(row.nodeId)));
        else {
          const node = rows.find((row) => row.nodeId === action.nodeIds[0]);
          if (node && held(node)) spectraBus.command("tray.act", { action: "trash" });
          else trashNodes(action.nodeIds);
        }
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
      trashNodes,
      held,
      inTrash,
      pick,
    ],
  );

  const rowCallbacks: RowCallbacks = useMemo(
    () => ({
      onPointerDown: (event, node) => {
        if (renamingId === node.nodeId) return;
        beginDrag(event, ...dragOf(node));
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
        const intent = pickIntent(event, selectionMode);
        if (inTrash) setSelection((current) => selectRow(current, rows, node.nodeId, intent));
        else pick(rows, node.nodeId, intent === "range" ? "range" : "toggle");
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
        openMenu({ x: event.clientX, y: event.clientY }, node);
      },
      onMenuButton: (event, node) => {
        const rect = (
          event.currentTarget as HTMLElement
        ).getBoundingClientRect();
        openMenu({ x: rect.left, y: rect.bottom }, node);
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
      dragOf,
      inTrash,
      openMenu,
      openNode,
      pick,
      renamingId,
      rows,
      run,
      selectionMode,
    ],
  );

  const showLocation = (flat && !onlyWhat) || (atTop && sections !== null);
  const itemCount = entries.filter((entry) => entry.kind !== "heading").length;
  const range = windowRange(Math.max(0, scrollTop - headHeight), viewportHeight, ROW_HEIGHT, entries.length);
  const visible = entries.slice(range.start, range.end);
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
  useSubPageSlide(scrollRef, "library", location.kind === "folder" ? location.nodeId ?? "top" : sharedPlace?.folderId ?? location.kind, crumbs.length);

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

  const sharedFolder = useSharedFolder(sharedPlace && !searching ? sharedPlace.folderId : null);
  const goToShared = useCallback((folderId: string, name: string) => navigate({ kind: "shared", folderId, name }), [navigate]);
  const seeShared = useCallback(() => navigate({ kind: "quick", view: "shared" }), [navigate]);
  /* The way back up from a shared folder: Shared, then the folders over it as far as the one that was shared. */
  const sharedSteps: CrumbStep[] = sharedPlace
    ? [{ label: "Shared", nodeId: "shared", away: true, onSelect: seeShared }, ...(sharedFolder?.crumbs ?? []).slice(0, -1).map((step): CrumbStep => ({ label: step.name, nodeId: String(step.folderId), away: true, onSelect: () => goToShared(String(step.folderId), step.name) }))]
    : [];
  /* The path in the bar says where this is; nothing over the contents repeats it. */
  const viewName = sharedPlace ? (sharedFolder?.name ?? (sharedPlace.name || "Shared folder")) : location.kind === "quick" ? QUICK_LABELS[location.view] : onlyWhat ? ONLY_LABELS[onlyWhat] : inTrash ? "Trash" : null;
  const heading = (
    <>
      <h1 className="sr-only">{viewName ?? (path?.node.nodeId === currentParentId ? path?.node.name : null) ?? floorLabel}</h1>
      {atTop && !searching ? <NewForYou compact /> : null}
    </>
  );
  /* Where the open folder comes from stands beside its name in the bar, a press away: nothing over the contents, so nothing moves when it is known. */
  const origin =
    inFolder && currentParentId && !trashedHere && !searching && path?.node.nodeId === currentParentId && path.node.kind === "folder" ? (
      <FolderSource
        key={currentParentId}
        node={path.node}
        source={path.node.from ? sourcesByKey.get(path.node.from) : undefined}
        disconnected={disconnectedHere}
        onRemove={() => trashNodes([path.node.nodeId])}
      />
    ) : null;
  const emptyState = sharedWithMe.size || foldersWithMe.length || worksWithMe.length || (location.kind === "trash" && removedWorks.length) ? null : (
    <EmptyState
      location={location}
      searching={searching}
      understood={narrowedSearch}
      onlyWork={foundWork !== null && box.understood.parts.length === 1 && !box.understood.words}
      term={box.all}
      scopeLabel={floorLabel}
      firstRun={firstRun && location.kind === "folder" && location.nodeId === floorId}
      filtered={hidden.length > 0 && location.kind !== "trash" && (only !== null || Boolean(source?.length))}
      onNewFolder={() => createFolderHere()}
      onClearFilter={() => setHidden([])}
    />
  );
  const cards = (contents: ReactNode, arriving?: string | null) => (
    <section
      className="library-cards spectra-composer-clearance min-w-0 flex-1 overflow-y-auto"
      data-card-size={cardSize}
      data-spectra-section="contents"
      data-shelf-here={inFolder ? (currentParentId ?? "root") : undefined}
      data-shelf-name={path?.node.nodeId === currentParentId ? path?.node.name : currentParentId ? undefined : floorLabel}
      onPointerDown={shelfBox}
    >
      {heading}
      {arriving === undefined ? null : <ArrivingShelf folderId={arriving} />}
      {contents}
    </section>
  );
  /** The visual stays as it is; the project begins with its file (components/code/turn-into-project.tsx). */
  const intoProject = async (node: TreeNode) => {
    try {
      const { artifact } = await getSpectraArtifactForDeepLink(node.sourceId as string);
      if (!artifact) throw new Error("This visual isn’t there any more.");
      const made = await actions.createWorkHere({ blueprintKey: "code", title: artifact.title, summary: `Begun from the visual ${artifact.title}`.slice(0, 200), content: projectFromVisual(artifact.content), parentId: null });
      router.push(projectHref(String(made.artifactId)));
    } catch (error) {
      toast.error("The project wasn’t made", { description: describeFailure(error, { fallback: "Try again in a moment." }).message });
    }
  };
  const onCardMenu = (event: React.MouseEvent, node: TreeNode) => {
    event.preventDefault();
    // Cards show work from across the Library, not only this listing's rows.
    shelfMenu(event, node);
  };

  const trayPlaces = useMemo(() => new Set(trayItems.flatMap((item) => (item.nodeId ? [item.nodeId] : []))), [trayItems]);
  useHoldSide();
  useSideDrive(
    {
      location,
      trail: !currentParentId ? [] : path?.node.nodeId === currentParentId ? [...path.ancestors.map((node) => node.nodeId), currentParentId] : [currentParentId],
      dropNodeId: railDropId,
      picked: trayPlaces,
      openArtifactId: activeWorkId,
    },
    {
        onPick: (node, intent, order) => {
          noteNodes([node]);
          pick(order.flatMap((id) => (id === node.nodeId ? node : (seenRef.current.get(id) ?? []))), node.nodeId, intent);
        },
        onLeave: () => gridRef.current?.focus({ preventScroll: true }),
        onNavigate: (next, trail) => {
          putSideAway();
          goTo(next, trail);
        },
        onOpen: (node) => {
          if (consumeSuppressedClick()) return;
          if (artifactOf(node)) putSideAway();
          openNode(node);
        },
        onToggle: toggleSideFolder,
        onBeginDrag: (event, node) =>
          beginDrag(event, ...dragOf(node)),
        onContextMenu: (event, node) => {
          event.preventDefault();
          openMenu({ x: event.clientX, y: event.clientY }, node);
        },
        onNodesSeen: noteNodes,
    },
  );

  /* Cards read their own pages, so the shelf says how many it shows; the list counts its rows. */
  const onShelf = useShelfCount(shelf ? currentParentId : null);
  const count = !shelf ? (loading ? undefined : itemCount) : onShelf?.count;
  const countGoesOn = shelf ? onShelf?.more : hasMore;
  const footWords = [
    count === undefined ? "" : `${count}${countGoesOn ? "+" : ""} ${count === 1 ? "item" : "items"}`,
    inTrash || sortKey === "sections" ? "" : `by ${SORT_LABELS[sortKey].toLowerCase()}`,
  ].filter(Boolean).join(", ");
  const makeHere = () => (onlyWhat === "works" ? startWork() : onlyWhat === "workspaces" && onNewWorkspace ? onNewWorkspace(null) : createWorkHere("document"));
  const addHere = () => setAdding({ place: herePlace() });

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
      {/* The Explorer's bar, one line across the page with the panel's own row beside it:
          getting around and where you are, then finding, how it looks, and making. */}
      <header ref={barRef} className="surface-bar library-bar">
        <div className="surface-bar-where">
          {toolbarLead}
          <nav aria-label="Location" className="flex min-w-0 items-center gap-0.5 overflow-hidden text-ui">
            {showBreadcrumbs ? (
              <LibraryCrumbs steps={inFolder && !searching ? crumbs : [...crumbs.slice(0, 1), ...(searching ? [] : sharedSteps)]} tail={searching ? `Results for “${box.all}”` : (viewName ?? undefined)} dropNodeId={drag?.target?.type === "into" ? drag.target.parentId : undefined} onNavigate={goTo} />
            ) : null}
          </nav>
          {searching || !(atTop || onlyWhat) ? null : <HelpButton />}
          {origin}
          {searching || !inFolder || onlyWhat ? null : placeTools}
        </div>

        <div className="surface-bar-tools">
          {inTrash || sharedPlace ? null : <SurfaceHiddenTypes hidden={hidden} onChange={setHidden} />}
          {inTrash || sharedPlace ? null : <SurfaceFromFilter value={fromFilter} onChange={setFromFilter} sources={[...sourcesByKey.values()]} />}
          <SurfaceSearch
            value={box.text}
            labels={box.labels}
            onRemoveLabel={box.remove}
            onTakeBackLabel={box.takeBack}
            onRest={box.rest}
            onClear={box.clear}
            descriptionId={searching ? searchHelpId : undefined}
            onChange={box.type}
            scopeLabel={floorLabel}
            className="surface-bar-search"
            onMoveToResults={() => {
              const first = rows[0];
              if (first) setSelection(selectRow(EMPTY_SELECTION, rows, first.nodeId, "replace"));
              gridRef.current?.focus({ preventScroll: true });
            }}
            onOpenFirstResult={() => {
              if (firstResult) openNode(firstResult);
            }}
          />
          {shelfable && !slimBar ? <SurfaceViewSwitch compact view={shelf ? "shelf" : "list"} onChange={setView} views={VIEW_CHOICES} /> : null}
          {inTrash || sharedPlace ? null : phone ? (
            <SurfaceMakeMenu disabled={busy || hostBusy} importing={importing} onNew={makeHere} onAdd={onImportFile ? addHere : undefined} />
          ) : (
            <>
              <SurfaceNewButton disabled={busy || hostBusy} onNew={makeHere} />
              {onImportFile ? <SurfaceAddButton disabled={busy || hostBusy} importing={importing} onAdd={addHere} /> : null}
            </>
          )}
          {onToggleSelect && selecting && !inTrash ? <SurfaceSelectToggle selecting onToggle={onToggleSelect} /> : null}
          <SurfaceMoreMenu
            place={inFolder && !onlyWhat ? placeEntries : undefined}
            look={slimBar && shelfable ? { view: shelf ? "shelf" : "list", views: VIEW_CHOICES, onChange: setView } : undefined}
            cardSize={shelf ? cardSize : undefined}
            onCardSizeChange={setCardSize}
            onPick={onToggleSelect && !selecting && !inTrash ? onToggleSelect : undefined}
            ordered={!inTrash}
            arrangeable={!shelf}
            hidden={hidden}
            onHiddenChange={setHidden}
            threadsShown={threadsShown}
            onThreadsChange={setThreadsShown}
            from={inTrash || !sourcesByKey.size ? undefined : <FromChoices value={fromFilter} onChange={setFromFilter} sources={[...sourcesByKey.values()]} />}
            sortKey={sortKey}
            direction={sortDirection}
            onSortKeyChange={chooseOrder}
            onDirectionChange={setSortDirection}
            onEmptyTrash={inTrash && rows.length > 0 ? () => requestPurge(rows, true) : undefined}
            onSelectAll={selectEverything}
          />
        </div>
      </header>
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
            <span>{loading ? "Searching…" : "Nothing found."}</span>
          ) : null}
          {firstResult ? (
            <span>Enter in search opens “{firstResult.name}”.</span>
          ) : null}
          {firstResult && selectedSearchResult && selectedSearchResult.nodeId !== firstResult.nodeId ? (
            <span>Enter in results opens “{selectedSearchResult.name}”.</span>
          ) : null}
        </div>
      ) : null}

      {foundWork ? (
        <button type="button" className="library-found-work" onClick={() => continueWork(foundWork.id, "overview")}>
          <Icon name="work" size={18} />
          <span className="min-w-0 flex-1 truncate">{foundWork.label}</span>
          <span className="library-found-work-open">Open the work</span>
        </button>
      ) : null}

      <SyncQuestions onOpenSettings={setSyncSettingsFor} />
      <SyncSettingsDialog nodeId={syncSettingsFor} onClose={() => setSyncSettingsFor(null)} />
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

        {sharedPlace && !searching ? (
          cards(<SharedFolderPage key={sharedPlace.folderId} folderId={sharedPlace.folderId} now={now} onGo={goToShared} onLeave={seeShared} onOpen={openNode} picking={picking} />)
        ) : shelf && onlyWhat ? (
          cards(<LibraryShelf only={onlyWhat} nodes={children.nodes} loading={loading} now={now} onOpen={openNode} onMenu={onCardMenu} onNewWorkspace={onNewWorkspace ? () => onNewWorkspace(null) : undefined} picking={picking} />)
        ) : shelf && location.kind === "quick" ? (
          cards(
            <>
              {location.view === "shared" ? <WorksWithMe works={worksWithMe} /> : null}
              {location.view === "shared" ? <FoldersWithMe now={now} onGo={goToShared} /> : null}
              {location.view === "shared" ? <SharedWithMe onOpenWork={onOpenWork} /> : null}
              {loading ? <LibraryShelfSkeleton /> : <ViewShelf nodes={plainRows} dated={location.view === "recent"} status={quick.status} loadMore={quick.loadMore} now={now} onOpen={openNode} onMenu={onCardMenu} picking={picking} empty={emptyState} label={location.view === "shared" ? "Shared by me" : undefined} />}
            </>,
          )
        ) : shelf && classFolder ? (
          cards(
            <ClassShelf
              key={classFolder.nodeId}
              folderId={classFolder.nodeId}
              workspaceId={classFolder.workspace?.workspaceId}
              name={classFolder.name}
              order={order}
              identity={classWorkspaceIdentity(classFolder, book)}
              providerClassId={book.idNamed(classFolder.name)}
              now={now}
              onOpen={openNode}
              onMenu={onCardMenu}
              onCreate={() => void createWorkAt("document", classFolder.nodeId)}
              picking={picking}
            />,
            classFolder.nodeId,
          )
        ) : shelf && atShelfRoot ? (
          cards(<LibraryShelf nodes={children.nodes} loading={loading} now={now} onOpen={openNode} onMenu={onCardMenu} onNewWorkspace={onNewWorkspace ? () => onNewWorkspace(null) : undefined} picking={picking} />, null)
        ) : shelf && folderShelf ? (
          cards(
            <FolderShelf
              key={folderShelf.nodeId}
              folderId={folderShelf.nodeId}
              workspaceId={folderShelf.kind === "workspace" ? folderShelf.workspace?.workspaceId : undefined}
              name={folderShelf.name}
              order={order}
              now={now}
              onOpen={openNode}
              onMenu={onCardMenu}
              onCreate={() => void createWorkAt("document", folderShelf.nodeId)}
              picking={picking}
            />,
            folderShelf.nodeId,
          )
        ) : shelf ? (
          cards(<LibraryShelfSkeleton />)
        ) : (
          <section
            className="@container/rows flex min-w-0 flex-1 flex-col"
            data-spectra-section="contents"
            // One press opens a row, so a habitual double press lands its second half on what opened: it never selects text there.
            onMouseDown={(event) => {
              if (event.detail > 1 && !(event.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) event.preventDefault();
            }}
          >
            <div
              ref={scrollRef}
              data-organizer-scroll
              onScroll={onScroll}
              onPointerDown={listBox}
              onClick={(event) => {
                if (!(event.target as HTMLElement).closest("[role='row'], button, a, input"))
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
                "library-list spectra-composer-clearance min-h-0 flex-1 overflow-y-auto",
                drag && "select-none",
              )}
            >
              <div ref={headRef}>
                {heading}
                {/* What others shared with the person leads the Shared view; their own shared artifacts list below. */}
                {onShared ? <WorksWithMe works={worksWithMe} /> : null}
                {onShared ? <FoldersWithMe now={now} onGo={goToShared} /> : null}
                {onShared ? <SharedWithMe onOpenWork={onOpenWork} /> : null}
                {inFolder && currentParentId && !searching ? <PeopleOverList folderId={currentParentId} spaceId={path?.node.nodeId === currentParentId ? path.node.workspace?.workspaceId : undefined} now={now} onOpen={openNode} picking={picking} /> : null}
                {location.kind === "trash" && !searching ? <RemovedWorks works={removedWorks} /> : null}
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
                        void run("Some items stayed in the Trash.", async () => {
                          const restored = await actions.restoreAll();
                          toast.success(restored === 1 ? "Restored." : `Restored ${restored} items.`);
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
              </div>
              <div
                ref={gridRef}
                role="grid"
                aria-label="Library contents"
                aria-rowcount={entries.length}
                tabIndex={0}
                onKeyDown={onKeyDown}
                className="library-grid"
              >
                <div className="library-columns flex items-center gap-2.5 pl-2 pr-1.5 text-micro font-semibold text-[var(--text-tertiary)]">
                  {selectionMode ? <span className="size-4 shrink-0" /> : null}
                  <span className="w-7 shrink-0" />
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
                  {showLocation ? (
                    <span className="hidden w-[190px] shrink-0 @5xl/rows:block">
                      {location.kind === "trash" ? "Deleted from" : "Location"}
                    </span>
                  ) : null}
                  {inTrash || onlyWhat ? null : <span className="hidden w-[150px] shrink-0 truncate @3xl/rows:block">From</span>}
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
                  {inTrash || onlyWhat ? null : (
                    <ColumnLabel
                      label="Size"
                      className="hidden w-[64px] shrink-0 justify-end text-right @2xl/rows:flex"
                      sorted={sortKey === "size" ? sortDirection : null}
                      onClick={() => cycleSort("size", sortKey, sortDirection, setSortKey, setSortDirection)}
                    />
                  )}
                  <ColumnLabel
                    label={location.kind === "trash" ? "Deleted" : "Edited"}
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
              {loading ? (
                <RowSkeleton />
              ) : entries.length === 0 && hasMore ? (
                <p role="status" className="px-2 py-6 text-body text-[var(--text-secondary)]">
                  Nothing here matches yet. Load more to keep looking.
                </p>
              ) : entries.length === 0 && arrivingHere.length ? null : entries.length === 0 ? (
                emptyState
              ) : (
                <div
                  data-organizer-rows
                  className="relative"
                  style={{ height: entries.length * ROW_HEIGHT }}
                  {...peek.handlers}
                >
                  {peek.card}
                  {visible.map((entry, index) => {
                    const top = (range.start + index) * ROW_HEIGHT;
                    if (entry.kind === "heading") return <ListHeading key={entry.key} entry={entry} top={top} />;
                    if (entry.kind === "unit") return <WorkRow key={entry.key} unit={entry.unit} top={top} now={now} picking={selectionMode} />;
                    if (entry.kind === "task") return <TaskRow key={entry.key} task={entry.task} top={top} picking={selectionMode} />;
                    const node = entry.node;
                    return (
                    <OrganizerRow
                      key={node.nodeId}
                      node={node}
                      top={top}
                      selected={isPicked(node)}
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
                      showLocation={showLocation}
                      sources={inTrash || onlyWhat ? undefined : sourcesByKey}
                      searchMatch={searching ? titleSearchMatch(node.name, understood.words) : undefined}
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
                    );
                  })}
                </div>
              )}
              {loading ? null : <ArrivingRows names={arrivingHere} />}
              </div>
            </div>

          </section>
        )}
      </div>
      {/* One bar at the foot of the page, wherever the last row ends. Its line is held while the contents are on their way. */}
      {phone ? null : (
        <footer className="library-foot">
          <span>{footWords}</span>
          {!shelf && hasMore && !loading ? (
            <button type="button" disabled={page.status === "LoadingMore"} onClick={() => page.loadMore(50)}>
              {page.status === "LoadingMore" ? "Loading…" : "Load more"}
            </button>
          ) : null}
        </footer>
      )}

      {menu ? (
        <NodeMenu
          menu={menu}
          nodes={menuNodes}
          location={location}
          inShared={inFolder && !searching && Boolean(path && [...path.ancestors, path.node].some((node) => node.sharedOut))}
          syncedRoots={syncedRoots}
          onClose={() => setMenu(null)}
          onOpen={openNode}
          // A folder on a shelf is named on its own card.
          onRename={(nodeId) => (shelf && menuNodes.some((node) => node.nodeId === nodeId && node.kind === "folder") ? nameFolder : setRenamingId)(nodeId)}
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
          onSetShared={(nodes, shared) =>
            void run(shared ? "Those artifacts stayed private." : "Those artifacts stayed shared.", async () => {
              const result = await setWorksShared({ nodeIds: nodes.map((node) => node.nodeId as Id<"orgNodes">), shared });
              const done = result.changed === 1 ? "1 artifact" : `${result.changed} artifacts`;
              if (result.changed) toast.success(shared ? `Shared ${done} with the space.` : `${done[0]!.toUpperCase()}${done.slice(1)} private again.`);
              if (result.skipped) toast.error(`${result.skipped} could not change: only your own artifacts in a space can be shared with it.`);
            })
          }
          onExport={(nodes) => setExporting(exportWorksOf(nodes))}
          onCopy={(nodes) =>
            void (async () => {
              for (const node of nodes)
                if (node.sourceId) await copyWorkHere(node.sourceId, { workspaceId: node.workspaceContextId, parentNodeId: node.parentId ?? "root" });
            })()
          }
          onIntoProject={(node) => void intoProject(node)}
          destinations={destinations}
          onAddToTray={(nodes) => void addToTray(nodes.map(trayItemOf))}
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
          onEditWorkspace={onEditWorkspace}
          onMakeWorkspace={(nodes) => void workspaceFrom(nodes.map((node) => node.nodeId))}
          onReveal={(node) => {
            box.clear();
            navigate({ kind: "folder", nodeId: node.parentId });
            setSelection({ ids: new Set(), anchorId: node.nodeId, cursorId: node.nodeId });
            setFoundId(node.nodeId);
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
          onSelectAll={selectEverything}
          onMenu={(at) => setMenu({ ...at, nodeIds: selectedNodes.map((node) => node.nodeId) })}
          onDelete={() => requestPurge(selectedNodes)}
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
  current: ListOrder,
  direction: SortDirection,
  setKey: (next: ListOrder) => void,
  setDirection: (next: SortDirection) => void,
) {
  if (current !== key) {
    setKey(key);
    setDirection(naturalDirection(key));
    return;
  }
  // A third click on the same column goes back to the usual order, so a sort is never a one-way door.
  if (direction === naturalDirection(key)) setDirection(direction === "asc" ? "desc" : "asc");
  else setKey("sections");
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
        "flex items-center gap-1 text-left text-micro font-semibold transition-colors hover:text-[var(--text-secondary)]",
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

/** Over the list of a folder shared with people: who is in it, and what they put there. */
function PeopleOverList({ folderId, spaceId, now, onOpen, picking }: { folderId: string; /** When the list is a space. */ spaceId?: string; now: number; onOpen: (node: TreeNode) => void; picking?: WorkPicking }) {
  const folder = useSharedFolder(spaceId ? null : folderId);
  if (spaceId)
    return (
      <div className="place-head px-4">
        <PlaceHere type="space" id={spaceId} />
      </div>
    );
  if (!folder?.mine) return null;
  return (
    <div className="px-4">
      <OwnSharedFolder folder={folder} />
      <PutByOthers folder={folder} now={now} onOpen={onOpen} picking={picking} />
    </div>
  );
}

function NodeMenu({
  menu,
  nodes,
  location,
  inShared,
  syncedRoots,
  onClose,
  onOpen,
  onRename,
  onTogglePin,
  onTrash,
  onRestore,
  onPurge,
  onSetShared,
  onCopy,
  onExport,
  destinations,
  onAddToTray,
  onMoveAsk,
  onShowIn,
  onDuplicateTo,
  onIntoProject,
  onColour,
  onNewFolder,
  onNewWork,
  onReveal,
  onAddHere,
  onSyncSettings,
  onManageSource,
  onKeepInSpectra,
  onMakeWorkspace,
  onEditWorkspace,
}: {
  menu: MenuState;
  nodes: TreeNode[];
  location: OrganizerLocation;
  /** These are in a folder shared with people. */
  inShared: boolean;
  /** Library folders that are a computer's synced folder. */
  syncedRoots: ReadonlyMap<string, unknown>;
  onClose: () => void;
  onOpen: (node: TreeNode) => void;
  onRename: (nodeId: string) => void;
  onTogglePin: (nodes: TreeNode[]) => void;
  onTrash: (nodeIds: string[]) => void;
  onRestore: (nodeIds: string[]) => void;
  onPurge: (nodes: TreeNode[]) => void;
  onSetShared: (nodes: TreeNode[], shared: boolean) => void;
  onCopy: (nodes: TreeNode[]) => void;
  /** Opens Export for the works among these. */
  onExport: (nodes: TreeNode[]) => void;
  /** The workspaces (and the Library outside them) things can be sent to. */
  destinations: readonly Destination[];
  onAddToTray: (nodes: TreeNode[]) => void;
  /** Opens the picker of workspaces and folders to move these to. */
  onMoveAsk: (nodes: TreeNode[]) => void;
  onShowIn: (nodes: TreeNode[], to: Destination) => void;
  onDuplicateTo: (nodes: TreeNode[], to: Destination) => void;
  /** A visual: a code project that begins with it. */
  onIntoProject: (node: TreeNode) => void;
  onColour: (nodes: TreeNode[]) => void;
  onNewFolder: () => void;
  onNewWork: (key: BlueprintChoiceKey) => void;
  onReveal: (node: TreeNode) => void;
  onAddHere?: (node: TreeNode) => void;
  onSyncSettings?: (node: TreeNode) => void;
  onManageSource?: (sourceKey: string) => void;
  onKeepInSpectra?: (node: TreeNode) => void;
  onMakeWorkspace: (nodes: TreeNode[]) => void;
  onEditWorkspace?: (workspaceId: string) => void;
}) {
  const single = nodes.length === 1 ? nodes[0] : null;
  const count = nodes.length;
  // The panel beside the Trash still lists what is in the Library.
  const inTrash = location.kind === "trash" && nodes.every((node) => node.trashedAt !== undefined);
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
  const tray = useTray((state) => state.items);
  const places = usePlaceActions();
  const linkable = nodes.flatMap((node) => (node.kind === "work" && node.sourceId ? [{ id: node.sourceId as string, title: node.name, ...(node.typeKey ? { type: node.typeKey } : {}) }] : []));
  const several = (one: string, many: string) => (count === 1 ? one : many.replace("#", String(count)));
  const blocks = menuBlocks<MenuBound>(type, (item) => {
    switch (item.id) {
      case "open":
        return single ? { glyph: isFolder ? ChevronRight : ArrowRight, label: single.kind !== "workspace" && isFolder ? "Open folder" : "Open", run: () => onOpen(single) } : null;
      case "reveal":
        return single && flat ? { glyph: Link2, label: item.label, run: () => onReveal(single) } : null;
      case "share":
        if (single?.workspace) return { glyph: Share2, label: item.label, run: () => openShare({ resourceType: "workspace", resourceId: single.workspace!.workspaceId, title: single.name }) };
        if (single?.kind === "folder") return { glyph: Share2, label: item.label, run: () => openShare({ resourceType: "folder", resourceId: single.nodeId, title: single.name }) };
        return work?.source?.owned && work.sourceId
          ? { glyph: Share2, label: item.label, run: () => openShare({ resourceType: work.source?.blueprintKey === "agent" ? "agent" : "artifact", resourceId: work.sourceId!, title: work.name, storageHome: work.source?.storageHome }) }
          : null;
      case "keep-private": {
        // Only where others would see it: in a folder shared with them.
        if (!count || !inShared || nodes.some((node) => node.kind !== "work" && node.kind !== "folder")) return null;
        const kept = nodes.every((node) => node.keptPrivate);
        return { glyph: kept ? Users : Lock, label: kept ? "Let the others see it" : item.label, run: () => void places.keepPrivate(nodes, !kept) };
      }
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
        return sendable ? { glyph: Columns3, label: type === "folder" && single ? item.label : "Put in a new space", run: () => onMakeWorkspace(nodes) } : null;
      case "tray":
        return !nodes.some(trayItemOf)
          ? null
          : nodes.every(trayHolds(tray))
            ? { glyph: Minus, label: "Take out of the tray", run: () => removeFromTray(nodes.flatMap((node) => trayItemOf(node)?.key ?? [])) }
            : { glyph: Plus, label: item.label, run: () => onAddToTray(nodes) };
      case "add-to-work":
        return linkable.length === count && count ? { glyph: Plus, label: item.label, toWork: linkable } : null;
      case "move":
        return sendable ? { glyph: ArrowRight, label: item.label, run: () => onMoveAsk(nodes) } : null;
      case "also-show-in":
        return sendable && elsewhere ? { glyph: Link2, label: item.label, send: (to) => onShowIn(nodes, to) } : null;
      case "duplicate":
        return duplicable && elsewhere ? { glyph: Copy, label: item.label, send: (to) => onDuplicateTo(nodes, to) } : null;
      case "embed":
        return work?.sourceId && work.source?.blueprintKey && embeddable(work.source.blueprintKey) ? { glyph: Layers, label: item.label, run: () => void spectraBus.command("reference.showElsewhere", { artifactId: work.sourceId! }) } : null;
      case "copy":
        return copyable ? { glyph: Copy, label: several("Make a copy", "Make # copies"), run: () => onCopy(nodes) } : null;
      case "into-project":
        return CODE_AVAILABLE && work?.sourceId && work.source?.nativeFormat === VISUAL ? { glyph: Code2, label: item.label, run: () => onIntoProject(work) } : null;
      case "export":
        return exportWorksOf(nodes).some((work) => exportable(work.kind)) ? { glyph: Download, label: count > 1 ? "Export…" : item.label, run: () => onExport(nodes) } : null;
      case "edit":
        return single?.workspace && onEditWorkspace ? { glyph: SlidersHorizontal, label: item.label, run: () => onEditWorkspace(single.workspace!.workspaceId) } : null;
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

  const entry = ({ item, bound }: (typeof blocks)[number][number]) => {
    const Glyph = bound.glyph;
    const glyph = <Glyph className={item.danger ? "size-3.5" : "size-3.5 text-[var(--text-tertiary)]"} />;
    if (bound.toWork) return <AddToWorkMenu key={item.id} artifacts={bound.toWork} label={bound.label} />;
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
                <Icon name={to.nodeId ? "folder" : "library"} size={14} />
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
        {item.shortcut ? <span className="ml-auto text-micro text-[var(--text-tertiary)] phone:hidden">{item.shortcut}</span> : null}
      </DropdownMenuItem>
    );
  };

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
              {block.filter(({ item }) => !item.more).map(entry)}
              {block.some(({ item }) => item.more) ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger data-menu-item="more">
                    <Ellipsis className="size-3.5 text-[var(--text-tertiary)]" />
                    More
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-[224px]">{block.filter(({ item }) => item.more).map(entry)}</DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
            </Fragment>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What one of the App Map's menu items does here: a press, or a list of places to send to. */
type MenuBound = { glyph: typeof Copy; label: string; run?: () => void; send?: (to: Destination) => void; toWork?: SetWork[] };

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
      {drag.mode === "reference" && drag.target?.type !== "beside" && drag.target?.type !== "embed" ? (
        <Link2 className="size-3.5 text-[var(--brand-primary)]" />
      ) : null}
      <span className="max-w-[220px] truncate font-medium">{drag.label}</span>
      <span className="text-[var(--text-tertiary)]">
        {drag.target?.type === "beside"
          ? "side by side"
          : drag.target?.type === "embed"
          ? "show it here"
          : drag.target?.type === "workspace"
          ? "make it a space"
          : drag.mode === "reference"
          ? "reference"
          : allowed
            ? "move"
            : (drag.reason ?? "")}
      </span>
    </div>,
    layerRoot(),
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
  understood,
  onlyWork,
  term,
  scopeLabel,
  firstRun,
  filtered,
  onNewFolder,
  onClearFilter,
}: {
  location: OrganizerLocation;
  searching: boolean;
  /** The search says more than words: a kind, days, a space or a work. */
  understood: boolean;
  /** Just a work's name, and the work is offered above. */
  onlyWork: boolean;
  term: string;
  scopeLabel: string;
  firstRun: boolean;
  filtered: boolean;
  onNewFolder: () => void;
  onClearFilter: () => void;
}) {
  const copy = searching && onlyWork
    ? { title: "Nothing is in this work yet", body: "What you make in it, or add to it, shows here." }
    : searching
    ? {
        title: `Nothing matches “${term.trim()}”`,
        body: understood ? "Take a label out of the search box to look for more." : `Search looks at names inside ${scopeLabel}.`,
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
          : location.kind === "only"
            ? location.what === "works"
              ? { title: "No works yet", body: "A work keeps the artifacts for one goal together and says what comes next. Press New to start one." }
              : { title: "No spaces yet", body: "A space is a place of its own you can share. Press New to make one." }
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
          className="mt-2 flex h-8 items-center gap-1.5 rounded-control px-3 text-ui font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          Show everything
        </button>
      ) : !searching && location.kind === "folder" ? (
        <button
          type="button"
          onClick={onNewFolder}
          className="mt-2 flex h-8 items-center gap-1.5 rounded-control px-3 text-ui font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <FolderPlus className="size-3.5" />
          New folder
        </button>
      ) : null}
    </div>
  );
}
