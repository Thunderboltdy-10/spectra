"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useTreeContainers } from "./tree-client";
import { nodeIdentity } from "./node-identity";

/**
 * While something is being dragged, the places at the top of the Library
 * (every workspace, General and the folders kept there) rise in a strip, so
 * a folder or work can be let go on any of them from wherever it is shown,
 * a workspace's own shelf included. Each place is a drop target for both
 * ways of dragging: the organiser's (`data-drop-node`) and the shelf's
 * (`data-shelf-place`).
 */
export function PlacesDock({
  dragging,
  overId,
  hereId,
}: {
  /** The organiser's own drag is under way. */
  dragging: boolean;
  /** The place the organiser's drag is over, to ring it. */
  overId?: string | null;
  /** The place being looked at, which needs no dock entry. */
  hereId?: string | null;
}) {
  const gathering = useShelfGathering();
  const shown = dragging || gathering;
  const { nodes } = useTreeContainers(null, shown);
  if (!shown || typeof document === "undefined") return null;
  const places = nodes.filter((node) => node.nodeId !== hereId && node.workspace?.status !== "archived");
  if (!places.length) return null;
  return createPortal(
    <div className="places-dock" role="group" aria-label="Move to a place">
      <span className="places-dock-label">Move to</span>
      <div className="places-dock-list">
        {places.map((node) => {
          const identity = nodeIdentity(node);
          const Icon = identity.icon;
          return (
            <span
              key={node.nodeId}
              className={cn("places-dock-place", overId === node.nodeId && "is-over")}
              data-drop-node={node.nodeId}
              data-drop-kind="container"
              data-shelf-place={node.nodeId}
              data-shelf-name={node.name}
            >
              <span aria-hidden className="places-dock-glyph" style={{ backgroundColor: identity.soft }}>
                <Icon className="size-[13px]" style={{ color: identity.color }} strokeWidth={1.9} />
              </span>
              <span className="min-w-0 truncate">{node.name}</span>
            </span>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

/** The shelf's card drag marks the page while it lasts (shelf-gather.ts). */
function useShelfGathering() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setOn(root.dataset.shelfGathering === "true");
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributes: true, attributeFilter: ["data-shelf-gathering"] });
    return () => watch.disconnect();
  }, []);
  return on;
}
