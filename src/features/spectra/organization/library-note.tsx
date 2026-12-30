"use client";

import { useMovingFiles } from "./moving-files";
import { useRef, type CSSProperties } from "react";
import { steady } from "@/components/ui/steady";
import { IsolatedErrorBoundary } from "@/components/global-error-boundary";
import { Icon } from "@/components/icons";
import type { ClassIdentity } from "../../../../shared/class-identity";
import { aiWorking } from "../artifacts/ai-working";
import { presentWork, workTypeMeta, type PresentedWorkType } from "../artifacts/presentation";
import { authoredSummary } from "../artifacts/identity";
import { useWorkPreview, type PreviewSource } from "../artifacts/use-work-previews";
import { useDeviceWorkAwayNote } from "../bridge/device-work-away";
import { warmNativeWork } from "../bridge/open-native";
import { WorkCardBody, workCardStyle } from "../components/work-card";
import { nodeIdentity, relativeTime } from "./node-identity";
import { isPlaceNode, type TreeNode, nodeObjectAttrs } from "./tree-client";
import { useShelfSelect } from "./shelf-selection";

/*
 * A work on a shelf (LIBRARY.md, "The shelf"): the same index card Home
 * shows, its face the work itself, read once the card nears the screen.
 * Where the shelf spans every place, the card wears the colour of the place
 * it lives in, so a class's work reads as that class's at a glance; inside a
 * place, or in none, it keeps its kind's colour.
 */
export function LibraryNote(props: LibraryNoteProps) {
  // One card that can't draw stays a plain, working way into its work; it never
  // takes the rest of the Library with it.
  return (
    <IsolatedErrorBoundary
      fallback={
        <button
          type="button"
          className="library-loose-item w-full"
          {...nodeObjectAttrs(props.node)}
          data-shelf-select={props.node.nodeId}
          onClick={() => props.onOpen(props.node)}
          onContextMenu={(event) => props.onMenu(event, props.node)}
        >
          <span className="min-w-0 flex-1 truncate">{props.node.name}</span>
        </button>
      }
    >
      <LibraryNoteCard {...props} />
    </IsolatedErrorBoundary>
  );
}

type LibraryNoteProps = {
  node: TreeNode;
  /** The place whose colour it wears; null keeps its kind's. */
  place: ClassIdentity | null;
  /** The place named at its foot; left out where the shelf is that place. */
  where?: string;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  /** While picking work (Select): whether this card is picked. Pressing it then picks rather than opens. */
  picked?: boolean;
};

const LibraryNoteCard = steady(function LibraryNoteCard({ node, place, where, now, onOpen, onMenu, picked }: LibraryNoteProps) {
  const picking = picked !== undefined;
  const type = workType(node);
  const card = useRef<HTMLButtonElement>(null);
  const preview = useWorkPreview(previewSource(node), card);
  const shared = sharedLabel(node);
  const away = useDeviceWorkAwayNote(node.source);
  const moving = useMovingFiles().labelOf(node.nodeId);
  const shelfPick = useShelfSelect(node);
  return (
    <button
      ref={card}
      data-device-away={away ? true : undefined}
      title={away ?? undefined}
      type="button"
      {...nodeObjectAttrs(node)}
      data-life-launch
      data-work-card={type}
      data-work-source={workSourceOf(node)}
      data-picking={picking || undefined}
      {...shelfPick.attrs}
      data-picked={picked || shelfPick.selected || undefined}
      aria-pressed={picking ? picked : shelfPick.selected || undefined}
      onPointerEnter={type === "resource" && node.sourceId && node.source?.owned !== false ? () => warmNativeWork(node.sourceId!, nativeFormatOf(node), true) : undefined}
      onClick={(event) => shelfPick.click(event) || onOpen(node)}
      onContextMenu={(event) => onMenu(event, node)}
      style={workCardStyle(type, place?.ink, node.name, nativeFormatOf(node))}
      className="work-card w-full text-left"
    >
      <WorkCardBody
        type={type}
        title={node.name}
        nativeFormat={nativeFormatOf(node)}
        preview={preview}
        summary={authoredSummary(node.source?.blueprintKey, node.source?.summary)}
        place={where}
        when={relativeTime(node.activityAt, now)}
        live={aiWorking(node.source)}
        marks={
          <>
            {shared ? (
              <span className="work-card-shared" title={shared} aria-label={shared}>
                <Icon name="people" size={12} />
              </span>
            ) : null}
            {moving ? (
              <span className="work-card-shared work-card-moving" title={moving} aria-label={moving}>
                <Icon name="syncing" size={12} />
              </span>
            ) : null}
          </>
        }
      />
      {picking ? <PickMark /> : null}
    </button>
  );
});

/** Whether other people can open this work, said the way its mark reads. */
export function sharedLabel(node: TreeNode) {
  if (node.kind !== "work") return null;
  if (node.source && node.source.owned === false) return "Shared with you";
  if (node.source?.shared) return "Shared by you";
  if (node.sharedWithWorkspace) return "Shared with the space";
  return null;
}

/** Picking work for Spectra or the tiles (Select): which work is picked, and how to pick or put back one. */
export type WorkPicking = {
  has: (node: TreeNode) => boolean;
  toggle: (node: TreeNode) => void;
  /** The same by a work's id, for what is drawn from elsewhere (a ManageBac task's planner work). */
  hasWork: (workId: string) => boolean;
  toggleWork: (workId: string, meta: { title: string; type: string }) => void;
};

/** Only work is picked; places still open while picking, so work can be gathered across them. */
export function pickable(node: TreeNode) {
  return node.kind === "work" && Boolean(node.sourceId);
}

/** The mark a picked card wears in its corner: an empty ring while picking, filled once picked. */
export function PickMark() {
  return (
    <span aria-hidden className="work-pick">
      <Icon name="check" size={13} />
    </span>
  );
}

/** The work a card stands for, so Spectra can pick that card up and carry it into a page. */
export function workSourceOf(node: TreeNode): string | undefined {
  if (node.kind === "work") return node.sourceId;
  return node.kind === "link" && node.target?.kind === "work" ? node.target.sourceId : undefined;
}

/** What a card reads its face from. */
export function previewSource(node: TreeNode): PreviewSource {
  // A reference (a workspace import adds these for work filed elsewhere) reads the work it points at.
  const sourceId = node.kind === "link" && node.target?.kind === "work" ? node.target.sourceId : node.sourceId;
  return {
    _id: sourceId ?? node.nodeId,
    // Without its source there is nothing to read; a file's face needs no read.
    blueprintKey: sourceId ? workType(node) : "resource",
    updatedAt: node.source?.updatedAt ?? node.updatedAt,
    // A file's name says what it is, and so whether its card can draw it.
    title: sourceId ? node.name : undefined,
    nativeFormat: nativeFormatOf(node),
    owned: node.source?.owned,
  };
}

/** The Office or OneNote format a row's work came from (a reference's, the work it points at). */
export function nativeFormatOf(node: TreeNode) {
  return node.source?.nativeFormat ?? node.target?.nativeFormat;
}

/** How a shelf row's work is shown: its type, or the app it came from. */
export function presentNode(node: TreeNode) {
  return presentWork(workType(node), node.name, nativeFormatOf(node));
}

/** The card kind a shelf row is: its work's type (a reference's, the work it points at), or a thread. */
export function workType(node: TreeNode): PresentedWorkType {
  if (node.kind === "thread") return "thread_reference";
  if (node.kind === "link" && node.target?.kind === "thread") return "thread_reference";
  // A reference can point at something that isn't a work, like a folder.
  const key = node.source?.blueprintKey ?? (node.kind === "link" ? node.target?.typeKey : undefined);
  return key && key in workTypeMeta ? (key as PresentedWorkType) : "resource";
}

/** One row of the side list: a place, or loose work, marked in its own colour. */
export function PlaceRow({
  node,
  onOpen,
  onMenu,
  picking,
}: {
  node: TreeNode;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  picking?: WorkPicking;
}) {
  const pick = picking && pickable(node) ? picking : null;
  const identity = nodeIdentity(node);
  const shelfPick = useShelfSelect(node);
  return (
    <button
      type="button"
      {...nodeObjectAttrs(node)}
      {...shelfPick.attrs}
      data-drop-node={isPlaceNode(node) ? (node.target?.nodeId ?? node.nodeId) : undefined}
      data-drop-kind={isPlaceNode(node) ? "container" : undefined}
      data-life-launch
      data-picking={pick ? true : undefined}
      data-picked={shelfPick.selected || undefined}
      aria-pressed={pick ? pick.has(node) : shelfPick.selected || undefined}
      onClick={(event) => shelfPick.click(event) || (pick ? pick.toggle(node) : onOpen(node))}
      onContextMenu={(event) => onMenu(event, node)}
      className="library-loose-item"
      style={{ "--loose-ink": identity.color } as CSSProperties}
    >
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
      <span className="shrink-0 text-caption text-[var(--text-tertiary)]">{identity.label}</span>
      {pick ? <PickMark /> : null}
    </button>
  );
}
