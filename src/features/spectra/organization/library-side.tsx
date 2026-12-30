"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { PhonePanelTab } from "@/components/ui/side-panel";
import { useSetupScene } from "../onboarding/setup-scene";
import { useLayoutProfile } from "../shell/layout-profile";
import { besideRoom } from "../panes/beside-place";
import { usePhone, useScene } from "../shell/phone";
import { artifactSeed, tabDrag } from "../panes/pane-drop";
import { presentNode } from "./library-note";
import { FolderIssuesProvider } from "../bridge/folder-issues";
import { HiddenTypesProvider, useHiddenTypesChoice } from "./hidden-types";
import { OrganizerRail, type OrganizerLocation, type RailHandlers } from "./organizer-rail";
import { useTreePlacement, type TreeNode } from "./tree-client";
import { OPEN_KEY, driveSide, sideActs, sideNodes, toggleSideFolder, useLibrarySide, type SideDrive } from "./library-side-store";

/*
 * The Library's side (LIBRARY.md, "The side"): one panel beside whatever the
 * Library shows, a folder, a work or an artifact on its own. Its folds, its
 * width and how far it is scrolled are the same everywhere. It is drawn once
 * and stays: the page only tells it where the person is (useSideDrive), so
 * going from one place to another never reads the tree again.
 */

/** With less room than this the side is drawn over the page, and only when asked for. */
const ROOM = 720;
/** An artifact is worked in, so it keeps this much before the side stands beside it. */
const ROOM_WITH_ARTIFACT = 900;

const { getState, setState } = useLibrarySide;

type FrameProps = { elsewhere: ReactNode; artifactOpen?: boolean; children: ReactNode };

/** The page's say in the side, for as long as it is on screen. */
export function useSideDrive(drive: SideDrive, acts: RailHandlers) {
  useLayoutEffect(() => {
    sideActs.current = acts;
    driveSide(drive);
  });
}

/** One set of handlers for the side's whole life; each press asks the page on screen. */
const RAIL_ACTS: RailHandlers = {
  onToggle: toggleSideFolder,
  onNavigate: (location, trail) => sideActs.current?.onNavigate(location, trail),
  onOpen: (node) => sideActs.current?.onOpen(node),
  onBeginDrag: (event, node) => sideActs.current?.onBeginDrag?.(event, node),
  onContextMenu: (event, node) => sideActs.current?.onContextMenu?.(event, node),
  dragProps: (node) => sideActs.current?.dragProps?.(node) ?? {},
  onNodesSeen: (nodes) => {
    for (const node of nodes) sideNodes.set(node.nodeId, node);
    sideActs.current?.onNodesSeen?.(nodes);
  },
};
const pick: RailHandlers["onPick"] = (node, intent, order) => sideActs.current?.onPick?.(node, intent, order);
const leave = () => sideActs.current?.onLeave?.();

function SideRail() {
  const drive = useLibrarySide((state) => state.drive);
  const held = useLibrarySide((state) => state.held);
  const expanded = useLibrarySide((state) => state.expanded);
  const hiddenTypes = useHiddenTypesChoice();
  // Picking, and Tab on to the list, are the list's: neither is offered without it.
  const handlers = useMemo(() => (held ? { ...RAIL_ACTS, onPick: pick, onLeave: leave } : RAIL_ACTS), [held]);
  if (!drive) return null;
  return (
    <HiddenTypesProvider value={hiddenTypes}>
      <FolderIssuesProvider>
        <OrganizerRail
          location={drive.location}
          trail={drive.trail}
          openArtifactId={drive.openArtifactId}
          expanded={expanded}
          dropNodeId={drive.dropNodeId}
          picked={drive.picked}
          className="w-full"
          handlers={handlers}
        />
      </FolderIssuesProvider>
    </HiddenTypesProvider>
  );
}

/** The page with the side beside it. `elsewhere` fills the side while the Library's list is not on screen. */
export function LibrarySideFrame(props: FrameProps) {
  return usePhone() ? <PhoneFrame {...props} /> : <WideFrame {...props} />;
}

/** On a phone the side is a sheet, brought up by its folder tab on the bar. */
function PhoneFrame({ elsewhere, children }: FrameProps) {
  const { over, held } = useLibrarySide();
  const onPage = useScene() === null;
  useLayoutEffect(() => {
    setState({ narrow: true, over: false });
    return () => setState({ narrow: false, over: false, slot: null });
  }, []);
  return (
    <div className="library-side-frame">
      {children}
      {onPage ? <PhonePanelTab id="library-side" icon="folderTree" title="Folders" open={over} onOpen={() => setState({ over: true })} /> : null}
      <BottomSheet open={over} onOpenChange={(open) => setState({ over: open })} label="Folders" tall>
        <div ref={takeSlot} className="library-side-sheet">
          <SideRail />
        </div>
      </BottomSheet>
      {held ? null : elsewhere}
    </div>
  );
}
const takeSlot = (slot: HTMLElement | null) => setState({ slot });

function WideFrame({ elsewhere, artifactOpen = false, children }: FrameProps) {
  const frame = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLElement>(null);
  const { open, over, narrow, held } = useLibrarySide();
  const shown = narrow ? over : open;
  // Beside a chat there is little room, so it starts closed there until they open it.
  const beside = useLayoutProfile().place === "host-panel";

  useLayoutEffect(() => {
    let kept: string | null = null;
    try {
      kept = window.localStorage.getItem(OPEN_KEY);
    } catch {
      // Without storage it starts as it does the first time.
    }
    setState({ slot: slot.current, open: kept ? kept !== "closed" : !beside, over: false });
    return () => setState({ slot: null, over: false });
  }, [beside]);

  // Setup talks about what is on the page (08): the side is away meanwhile, and back as it was afterwards.
  const shownInSetup = useSetupScene().library !== null;
  useLayoutEffect(() => {
    if (!shownInSetup) return;
    const was = getState().open;
    setState({ open: false });
    return () => setState({ open: was });
  }, [shownInSetup]);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const width = element.getBoundingClientRect().width + besideRoom();
      const next = width > 0 && width < (artifactOpen ? ROOM_WITH_ARTIFACT : ROOM);
      if (next !== getState().narrow) setState({ narrow: next, over: false });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [artifactOpen]);

  // Over the page it is a menu: a press outside it, or Escape, puts it back.
  useEffect(() => {
    if (!narrow || !over) return;
    const close = () => setState({ over: false });
    const press = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!slot.current?.contains(target) && !target.closest("[data-library-side-toggle], [role='menu']")) close();
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && close();
    document.addEventListener("pointerdown", press);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("keydown", key);
    };
  }, [narrow, over]);

  return (
    <div ref={frame} className="library-side-frame">
      <aside ref={slot} hidden={!shown} data-over={narrow || undefined} className="library-quick-pane spectra-composer-clearance">
        {shown ? <SideRail /> : null}
        <PanelResizer target={frame} variable="--library-pane-width" storageKey="spectra.library.paneWidth" min={208} max={420} initial={232} label="Resize the sidebar" />
      </aside>
      {held ? null : elsewhere}
      {children}
    </div>
  );
}

/** The Library's list drives the side itself, with its picking and dragging, for as long as it is on screen. */
export function useHoldSide() {
  useLayoutEffect(() => {
    setState({ held: true });
    return () => setState({ held: false });
  }, []);
}

/** The way back to a place chosen in the side of a page too narrow for both. */
export const putSideAway = () => {
  if (getState().over) setState({ over: false });
};

/** Drives the side while a work or an artifact fills the page: it goes back to the Library or opens what is pressed. */
export function LibrarySideElsewhere({
  artifactId,
  onGo,
  onOpen,
}: {
  /** The artifact on screen, marked where it lives. Without one, a work is. */
  artifactId?: string | null;
  /** `workspaceId` is the workspace the folder is in, if any. */
  onGo: (location: OrganizerLocation, workspaceId?: string) => void;
  onOpen: (artifactId: string) => void;
}) {
  const placement = useTreePlacement("work", artifactId);
  const handlers = useMemo(
    () => ({
      onToggle: toggleSideFolder,
      onNavigate: (location: OrganizerLocation, trail?: readonly TreeNode[]) => {
        putSideAway();
        const place = trail?.find((node) => node.kind === "workspace");
        // A workspace pressed itself opens at its top.
        onGo(location.kind === "folder" && location.nodeId === place?.nodeId ? { kind: "folder", nodeId: null } : location, place?.workspace?.workspaceId);
      },
      onOpen: (node: TreeNode) => {
        const id = artifactOf(node);
        if (!id) return;
        putSideAway();
        onOpen(id);
      },
      dragProps: (node: TreeNode) => {
        const id = artifactOf(node);
        return id ? tabDrag(artifactSeed(id, node.name, presentNode(node).glyph)) : {};
      },
    }),
    [onGo, onOpen],
  );
  useSideDrive(
    {
      location: artifactId ? { kind: "folder", nodeId: "" } : { kind: "only", what: "works" },
      // The artifact's own row is marked when its folder is unfolded, else the folder is.
      trail: artifactId ? (placement?.ancestors ?? []).map((node) => node.nodeId) : [],
      openArtifactId: artifactId,
    },
    handlers,
  );
  return null;
}

/** The artifact a row stands for, a reference's own target included. */
export function artifactOf(node: TreeNode): string | null {
  const kind = node.target?.kind ?? node.kind;
  return kind === "work" ? (node.target?.sourceId ?? node.sourceId ?? null) : null;
}
