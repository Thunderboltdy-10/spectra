"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { PhonePanelTab } from "@/components/ui/side-panel";
import { useLayoutProfile } from "../shell/layout-profile";
import { usePhone, useScene } from "../shell/phone";
import { artifactSeed, tabDrag } from "../panes/pane-drop";
import { presentNode } from "./library-note";
import { OrganizerRail, type OrganizerLocation } from "./organizer-rail";
import { useTreePlacement, type TreeNode } from "./tree-client";
import { OPEN_KEY, toggleSideFolder, unfoldTo, useLibrarySide } from "./library-side-store";

/*
 * The Library's side (LIBRARY.md, "The side"): one panel beside whatever the
 * Library shows, a folder, a work or an artifact on its own. Its folds, its
 * width and how far it is scrolled are the same everywhere, so going from one
 * to another never loses the place.
 */

/** With less room than this the side is drawn over the page, and only when asked for. */
const ROOM = 720;
/** An artifact is worked in, so it keeps this much before the side stands beside it. */
const ROOM_WITH_ARTIFACT = 900;

const { getState, setState } = useLibrarySide;

type FrameProps = { elsewhere: ReactNode; artifactOpen?: boolean; children: ReactNode };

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
          {held ? null : elsewhere}
        </div>
      </BottomSheet>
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

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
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
        {shown && !held ? elsewhere : null}
        <PanelResizer target={frame} variable="--library-pane-width" storageKey="spectra.library.paneWidth" min={208} max={420} initial={232} label="Resize the sidebar" />
      </aside>
      {children}
    </div>
  );
}

/** Puts the Library's own panel in the side, for as long as its list is on screen. */
export function LibrarySideContent({ children }: { children: ReactNode }) {
  const { slot, open, over, narrow } = useLibrarySide();
  useLayoutEffect(() => {
    setState({ held: true });
    return () => setState({ held: false });
  }, []);
  return slot && (narrow ? over : open) ? createPortal(children, slot) : null;
}

/** The way back to a place chosen in the side of a page too narrow for both. */
export const putSideAway = () => {
  if (getState().over) setState({ over: false });
};

/** The side while a work or an artifact fills the page: the same panel, going back to the Library or opening what is pressed. */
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
  const expanded = useLibrarySide((state) => state.expanded);
  const placement = useTreePlacement("work", artifactId);
  const placeId = placement?.node.nodeId;
  useEffect(() => {
    if (placeId && placement) unfoldTo(placeId, placement.ancestors);
  }, [placeId, placement]);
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
  return (
    <OrganizerRail
      location={artifactId ? { kind: "folder", nodeId: "" } : { kind: "only", what: "works" }}
      openArtifactId={artifactId}
      expanded={expanded}
      dropNodeId={undefined}
      className="w-full"
      handlers={handlers}
    />
  );
}

/** The artifact a row stands for, a reference's own target included. */
export function artifactOf(node: TreeNode): string | null {
  const kind = node.target?.kind ?? node.kind;
  return kind === "work" ? (node.target?.sourceId ?? node.sourceId ?? null) : null;
}
