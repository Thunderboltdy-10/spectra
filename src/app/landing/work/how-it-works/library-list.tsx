"use client";

import { useMemo } from "react";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { useComingUp } from "@/features/spectra/organization/library-shelf";
import { ListHeading, TaskRow, WorkRow } from "@/features/spectra/organization/list-section-rows";
import { entriesOf, placeSections, topSections } from "@/features/spectra/organization/list-sections";
import { OrganizerRow, ROW_HEIGHT, type RowCallbacks } from "@/features/spectra/organization/organizer-row";
import { useFoldedSections } from "@/features/spectra/organization/shelf-fold";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { inProgress } from "@/features/spectra/work-units/work-unit-model";
import { useWorkUnits } from "@/features/spectra/work-units/use-work-units";
import { useWorld } from "../../kit/world-context";
import { STORY } from "../../world/story";
import type { HowWorld } from "./how-world";

/* The Library as a list: the app's own rows, under the same sections as its cards. */

const noop = () => undefined;
const now = STORY.evening;

export function LibraryList({ place, onOpen }: { place: TreeNode | null; onOpen: (node: TreeNode) => void }) {
  const world = useWorld() as HowWorld;
  const book = useClassBook();
  const folded = useFoldedSections();
  const units = useWorkUnits();
  const tasks = useComingUp(now, !place);
  const entries = useMemo(() => {
    const active = inProgress(units ?? []);
    const rows = world.rows();
    const sections = place
      ? placeSections({ folders: [], contents: rows.filter((row) => row.parentId === place.nodeId), units: active, now })
      : topSections({ top: world.places, workspaces: world.places, recent: rows, units: active, tasks, now });
    return entriesOf(sections, folded);
  }, [folded, place, tasks, units, world]);
  const callbacks = useMemo<RowCallbacks>(
    () => ({ onPointerDown: noop, onClick: (_, node) => onOpen(node), onDoubleClick: noop, onOpen, onContextMenu: noop, onMenuButton: noop, onTogglePin: noop, onCommitRename: noop, onCancelRename: noop }),
    [onOpen],
  );
  return (
    <div role="grid" aria-label="Library contents" className="library-grid hw-library-list @container/rows">
      <div className="library-columns flex items-center gap-2.5 pl-2 pr-1.5 text-micro font-semibold text-[var(--text-tertiary)]">
        <span className="w-7 shrink-0" />
        <span className="min-w-0 flex-1">Name</span>
        <span className="hidden w-[104px] shrink-0 @xl/rows:block">Type</span>
        <span className="hidden w-[76px] shrink-0 text-right @lg/rows:block">Updated</span>
        <span className="w-[52px] shrink-0" />
      </div>
      <div className="relative" data-organizer-rows style={{ height: entries.length * ROW_HEIGHT }}>
        {entries.map((entry, index) => {
          const top = index * ROW_HEIGHT;
          if (entry.kind === "heading") return <ListHeading key={entry.key} entry={entry} top={top} />;
          if (entry.kind === "unit") return <WorkRow key={entry.key} unit={entry.unit} top={top} now={now} picking={false} />;
          if (entry.kind === "task") return <TaskRow key={entry.key} task={entry.task} top={top} picking={false} />;
          const { node } = entry;
          return (
            <OrganizerRow
              key={entry.key}
              node={node}
              top={top}
              selected={false}
              active={false}
              cursor={false}
              renaming={false}
              dropRing={false}
              insertion={null}
              showLocation={false}
              now={now}
              callbacks={callbacks}
              ink={node.kind === "workspace" ? (book.named(node.name)?.ink ?? node.workspace?.color) : undefined}
            />
          );
        })}
      </div>
    </div>
  );
}
