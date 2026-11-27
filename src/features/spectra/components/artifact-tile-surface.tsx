"use client";

import dynamic from "next/dynamic";
import { HostLayer } from "@/components/ui/layer-context";
import { GitCompareArrows as SideBySide, GripVertical, Maximize2, Plus, X } from "@/components/icons/glyph-icons";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { useSpectraContextStore } from "@/stores/spectra-context-store";
import { StudioSplitPlaceholder } from "./artifact-studio-shell";
import type { SpectraArtifact } from "../data/api";
import type { ApplicationCommandDispatcher } from "../commands/application-dispatcher";
import { getWorkDefinition } from "../work/registry";
import { isArtifactTypeKey } from "../artifacts/registry";
import { presentArtifact } from "../artifacts/presentation";
import { spectraBus } from "../events";
import {
  createAutomaticWorkbenchLayout,
  collectWorkbenchTabs,
  enforceWorkbenchMinimums,
  firstWorkbenchPaneId,
  readSharedWorkbenchSession,
  swapWorkbenchPanes,
  writeSharedWorkbenchSession,
  validateWorkbenchTree,
  type WorkbenchNode,
} from "../workbench";
import { WorkbenchSplitTree } from "./workbench-split-tree";
import { matchesAllWords, mergeMeaningMatches, useMeaningHits } from "../semantic/meaning-matches";

type ArtifactTileSurfaceProps = {
  artifacts: SpectraArtifact[];
  allArtifacts: SpectraArtifact[];
  dirtyIds: Set<string>;
  busyArtifactId?: string | null;
  sourceLabel: string;
  isolated?: boolean;
  actionSlot?: ReactNode;
  continuedThreadId?: string | null;
  onCloseArtifact: (artifactId: string) => void;
  onCloseAll: () => void;
  onAddArtifact?: (artifactId: string) => void;
  onFocusSet: () => void;
  onArchive?: (artifact: SpectraArtifact) => Promise<void> | void;
  onDirtyChange: (artifactId: string, dirty: boolean) => void;
  onContinueThread?: (threadId: string, title: string) => void;
  onOpenThread?: (thread: { id: string; title: string }) => void;
  executeApplicationCommand?: ApplicationCommandDispatcher;
};

const ArtifactStudio = dynamic(
  () => import("./artifact-studio").then((module) => module.ArtifactStudio),
  { loading: () => <StudioSplitPlaceholder /> },
);

export function ArtifactTileSurface({
  artifacts,
  allArtifacts,
  dirtyIds,
  busyArtifactId,
  sourceLabel,
  isolated = false,
  actionSlot,
  continuedThreadId,
  onCloseArtifact,
  onCloseAll,
  onAddArtifact,
  onFocusSet,
  onArchive,
  onDirtyChange,
  onContinueThread,
  onOpenThread,
  executeApplicationCommand,
}: ArtifactTileSurfaceProps) {
  const uniqueArtifacts = useMemo(
    () =>
      artifacts.filter(
        (artifact, index, rows) =>
          rows.findIndex((row) => row._id === artifact._id) === index,
      ),
    [artifacts],
  );
  const order = useSpectraContextStore((state) => state.tileArtifactIds);
  const moveTileBefore = useSpectraContextStore(
    (state) => state.moveTileBefore,
  );
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const stageRef = useRef<HTMLElement | null>(null);
  const [inlineSize, setInlineSize] = useState(1200);
  const visibleArtifacts = useMemo(
    () =>
      [...uniqueArtifacts].sort(
        (a, b) =>
          (order.indexOf(a._id) < 0 ? 999 : order.indexOf(a._id)) -
          (order.indexOf(b._id) < 0 ? 999 : order.indexOf(b._id)),
      ),
    [order, uniqueArtifacts],
  );
  const workbenchTabs = useMemo(
    () =>
      visibleArtifacts.map((artifact) => {
        const responsive = isArtifactTypeKey(artifact.blueprintKey)
          ? getWorkDefinition(artifact.blueprintKey).responsive
          : { minInlineSize: 320, preferredInlineSize: 640 };
        return {
          id: artifact._id,
          title: artifact.title,
          minInlineSize: responsive.minInlineSize,
          preferredInlineSize: responsive.preferredInlineSize,
        };
      }),
    [visibleArtifacts],
  );
  const automaticLayout = useMemo(
    () => createAutomaticWorkbenchLayout(workbenchTabs),
    [workbenchTabs],
  );
  // Which works are laid out, not their order: a tile moved by hand keeps the layout it was moved in.
  const tabSignature = workbenchTabs.map((tab) => tab.id).sort().join(":");
  const [layout, setLayout] = useState<WorkbenchNode | null>(null);
  const [fallbackLayout, setFallbackLayout] = useState<WorkbenchNode | null>(
    null,
  );
  useEffect(() => {
    const session = readSharedWorkbenchSession(window.localStorage);
    const storedIds = session.openPanes
      ? collectWorkbenchTabs(session.openPanes)
          .map((tab) => tab.id)
          .sort()
          .join(":")
      : "";
    const nextIds = workbenchTabs
      .map((tab) => tab.id)
      .sort()
      .join(":");
    setLayout(
      session.openPanes &&
        storedIds === nextIds &&
        validateWorkbenchTree(session.openPanes).length === 0
        ? session.openPanes
        : automaticLayout,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the works laid out are represented by tabSignature
  }, [tabSignature]);
  useEffect(() => {
    if (!layout) return;
    const session = readSharedWorkbenchSession(window.localStorage);
    writeSharedWorkbenchSession(window.localStorage, {
      ...session,
      openPanes: layout,
      activePaneId: firstWorkbenchPaneId(layout),
    });
  }, [layout]);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setInlineSize(entry?.contentRect.width ?? 1200),
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  const fittedLayout = useMemo(
    () => (layout ? enforceWorkbenchMinimums(layout, inlineSize) : null),
    [inlineSize, layout],
  );
  const minimumFallback = Boolean(
    layout?.type === "split" && fittedLayout?.type === "pane",
  );
  const renderedLayout =
    minimumFallback && fallbackLayout ? fallbackLayout : fittedLayout;
  useEffect(() => setFallbackLayout(null), [inlineSize, layout]);

  // A tile dropped on another trades places with it, and the order follows.
  function dropOn(event: DragEvent, targetId: string) {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTargetId(null);
    if (draggingId === targetId) return;
    setLayout((current) => (current ? swapWorkbenchPanes(current, draggingId, targetId) : current));
    moveTileBefore(draggingId, targetId);
  }

  function safeClose(artifactId: string) {
    if (dirtyIds.has(artifactId)) {
      void spectraBus.command("work.requestClose", { workId: artifactId });
      return;
    }
    onCloseArtifact(artifactId);
  }

  function safeCloseAll() {
    const dirty = visibleArtifacts.find((artifact) =>
      dirtyIds.has(artifact._id),
    );
    if (dirty) {
      void spectraBus.command("work.requestClose", { workId: dirty._id });
      return;
    }
    onCloseAll();
  }

  if (visibleArtifacts.length === 0) return null;

  return (
    <HostLayer layer={isolated ? undefined : "panel"}>
    <section
      ref={stageRef}
      className={
        isolated
          ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-primary)]"
          : "absolute inset-0 z-panel flex min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--bg-primary)]"
      }
      aria-label={isolated ? "Focused artifact set" : "Workbench split layout"}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("application/x-spectra-artifact"))
          event.preventDefault();
      }}
      onDrop={(event) => {
        const artifactId =
          event.dataTransfer.getData("application/x-spectra-artifact") ||
          event.dataTransfer.getData("text/plain");
        if (
          artifactId &&
          allArtifacts.some((artifact) => artifact._id === artifactId)
        ) {
          event.preventDefault();
          onAddArtifact?.(artifactId);
        }
      }}
    >
      {/* The set's own bar, on the same ground as the works: what this is on
          the left, what can be done with all of it on the right. */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] pl-4 pr-2">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-ui text-[var(--text-secondary)]">
          <SideBySide aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
          <span className="truncate">
            {visibleArtifacts.length === 1 ? "1 work" : `${visibleArtifacts.length} works side by side`}
          </span>
        </span>
        {actionSlot}
        {onAddArtifact ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setAddOpen((value) => !value)}
              className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-ui font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Add an artifact beside these"
              aria-expanded={addOpen}
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
            {addOpen ? (
              <AddWorkPicker
                artifacts={allArtifacts.filter((artifact) => !visibleArtifacts.some((visible) => visible._id === artifact._id))}
                onPick={(artifactId) => {
                  onAddArtifact(artifactId);
                  setAddOpen(false);
                }}
                onClose={() => setAddOpen(false)}
              />
            ) : null}
          </div>
        ) : null}
        {isolated ? null : (
          <button
            type="button"
            onClick={onFocusSet}
            className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-ui font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            title="Give these artifacts their own tab"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Own tab
          </button>
        )}
        <button
          type="button"
          onClick={safeCloseAll}
          className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-ui font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          title="Close every artifact here"
        >
          <X className="h-3.5 w-3.5" />
          Close all
        </button>
      </div>
      <div
        className="flex h-full min-h-0 min-w-0 flex-1"
        data-workbench-valid={
          renderedLayout
            ? validateWorkbenchTree(renderedLayout).length === 0
            : true
        }
      >
        {renderedLayout ? (
          <WorkbenchSplitTree
            node={renderedLayout}
            onChange={minimumFallback ? setFallbackLayout : setLayout}
            showPaneFocus={false}
            chrome="none"
            renderTab={(tab) => {
              const artifact = visibleArtifacts.find(
                (item) => item._id === tab.id,
              )!;
              return (
                <div
                  onDragOver={(event) => {
                    if (!draggingId) return;
                    event.preventDefault();
                    setDropTargetId(artifact._id === draggingId ? null : artifact._id);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTargetId(null);
                  }}
                  onDrop={(event) => dropOn(event, artifact._id)}
                  data-dragging={draggingId === artifact._id || undefined}
                  data-drop-target={dropTargetId === artifact._id || undefined}
                  className="tile-slot relative flex h-full min-h-0 min-w-0 flex-1"
                >
                  {visibleArtifacts.length > 1 ? (
                    <span
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("application/x-spectra-tile", artifact._id);
                        const tile = event.currentTarget.parentElement;
                        if (tile) event.dataTransfer.setDragImage(tile, 24, 24);
                        setDraggingId(artifact._id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDropTargetId(null);
                      }}
                      className="tile-grip"
                      title="Drag onto another artifact to trade places"
                      aria-hidden
                    >
                      <GripVertical className="h-3.5 w-3.5 rotate-90" />
                    </span>
                  ) : null}
                  <ArtifactStudio
                    mode="tab"
                    compact={false}
                    artifact={artifact}
                    artifacts={allArtifacts}
                    tabs={[]}
                    dirtyIds={dirtyIds}
                    busy={busyArtifactId === artifact._id}
                    sourceLabel={sourceLabel}
                    onClose={() => safeClose(artifact._id)}
                    onExpand={() => undefined}
                    onActivateTab={() => undefined}
                    onCloseTab={onCloseArtifact}
                    onArchive={onArchive}
                    onDirtyChange={onDirtyChange}
                  onContinueThread={onContinueThread}
                  onOpenThread={onOpenThread}
                    continuedThreadId={continuedThreadId}
                    executeApplicationCommand={executeApplicationCommand}
                  />
                </div>
              );
            }}
          />
        ) : null}
      </div>
    </section>
    </HostLayer>
  );
}

/** The works that can join the set, found by name; Escape or a click away closes it. */
function AddWorkPicker({
  artifacts,
  onPick,
  onClose,
}: {
  artifacts: SpectraArtifact[];
  onPick: (artifactId: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!rootRef.current?.parentElement?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  const meaning = useMeaningHits(query, ["artifact"]);
  const found = query.trim()
    ? mergeMeaningMatches({
        literal: artifacts.filter((artifact) => matchesAllWords(`${artifact.title} ${artifact.summary ?? ""}`, query)),
        hits: meaning.hits,
        known: artifacts,
        idOf: (artifact) => artifact._id,
      })
    : artifacts;
  return (
    <div
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
      className="absolute right-0 top-[calc(100%+7px)] z-dropdown flex max-h-[340px] w-[280px] flex-col overflow-hidden rounded-card border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-hover"
    >
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && found[0]) onPick(found[0]._id);
        }}
        placeholder="Find an artifact to add"
        aria-label="Find an artifact to add"
        className="h-10 shrink-0 border-b border-[var(--border-subtle)] bg-transparent px-3 text-ui text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {found.map((artifact) => (
          <button
            key={artifact._id}
            type="button"
            onClick={() => onPick(artifact._id)}
            className="flex w-full items-center gap-2 rounded-control px-2.5 py-2 text-left transition hover:bg-[var(--bg-hover)]"
          >
            <span className="min-w-0 flex-1 truncate text-ui text-[var(--text-primary)]">{artifact.title}</span>
            <span className="text-micro text-[var(--text-tertiary)]">{presentArtifact(artifact).label}</span>
          </button>
        ))}
        {found.length === 0 ? (
          <p className="px-2.5 py-3 text-caption text-[var(--text-tertiary)]">
            {artifacts.length ? "No artifact by that name." : "Every artifact is already here."}
          </p>
        ) : null}
      </div>
    </div>
  );
}
