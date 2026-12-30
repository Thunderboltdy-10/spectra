"use client";

import { Icon } from "@/components/icons";
import { ChevronRight } from "@/components/icons/glyph-icons";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";
import { usePhone } from "../shell/phone";
import type { OrganizerLocation } from "./organizer-rail";
import type { TreeNode } from "./tree-client";

/*
 * Where the reader stands in the Library (LIBRARY.md, "The path"): the
 * Library's home, then each place on the way down, the last one the place they
 * are in. A workspace is one of those places, so the path runs through it
 * like any folder. Every step is a way back and a place to drop things.
 */

export type CrumbStep = {
  label: string;
  /** The node the step stands for; null is the top. */
  nodeId: string | null;
  /** How to get there, when it is not a plain folder move (leaving a workspace). */
  onSelect?: () => void;
  /** In somebody else's Library: a way back, but nothing can be dropped there. */
  away?: true;
};

export function LibraryCrumbs({
  steps,
  tail,
  dropNodeId,
  onNavigate,
}: {
  /** The top first, the place the reader is in last. */
  steps: readonly CrumbStep[];
  /** A way of looking rather than a place (Recent, Trash), after the top. */
  tail?: string;
  /** The step a drag is hovering, to ring it. */
  dropNodeId?: string | null;
  onNavigate: (location: OrganizerLocation) => void;
}) {
  if (usePhone()) {
    // One line in the hand: the place you are in, and the way back up to the one it is in.
    const above = tail ? steps.at(-1) : steps.at(-2);
    const name = tail ?? steps.at(-1)?.label;
    return (
      <>
        {above ? <IconButton icon="arrowLeft" label={`Back to ${above.label}`} onClick={above.onSelect ?? (() => onNavigate({ kind: "folder", nodeId: above.nodeId }))} /> : null}
        <h1 className="library-place-name" data-inside={above ? "" : undefined}>{name}</h1>
      </>
    );
  }
  return (
    <>
      {steps.map((step, index) => {
        const home = index === 0;
        const active = !tail && index === steps.length - 1;
        const go = step.onSelect ?? (() => onNavigate({ kind: "folder", nodeId: step.nodeId }));
        return (
          <div key={step.nodeId ?? "top"} className={cn("library-crumb", !active && "[flex-shrink:4]", home && "shrink-0")}>
            {home ? null : <ChevronRight aria-hidden className="library-crumb-gap" />}
            <button
              type="button"
              data-drop-node={step.away ? undefined : (step.nodeId ?? "root")}
              data-drop-kind={step.away ? undefined : "container"}
              data-shelf-place={step.nodeId && !active && !step.away ? step.nodeId : undefined}
              data-shelf-name={step.nodeId && !active && !step.away ? step.label : undefined}
              data-life-receive
              aria-current={active ? "location" : undefined}
              aria-label={home ? step.label : undefined}
              title={home ? step.label : undefined}
              onClick={go}
              className={cn(
                "library-crumb-step",
                dropNodeId !== undefined && dropNodeId === step.nodeId && "ring-2 ring-brand",
              )}
            >
              {home ? <Icon name="home" size={17} /> : <span className="truncate">{step.label}</span>}
            </button>
          </div>
        );
      })}
      {tail ? (
        <div className="library-crumb">
          <ChevronRight aria-hidden className="library-crumb-gap" />
          <span aria-current="location" className="library-crumb-step">
            <span className="truncate">{tail}</span>
          </span>
        </div>
      ) : null}
    </>
  );
}

/** The steps from the top to the open folder: the top, the workspace when one is open, then each folder. */
export function crumbSteps({
  path,
  floor,
  onLeaveFloor,
}: {
  /** The open folder's ancestors and itself, from the top. */
  path: readonly TreeNode[];
  /** The workspace the surface is in, if any. */
  floor: { nodeId: string; label: string } | null;
  /** Steps out of the workspace to the top. */
  onLeaveFloor?: () => void;
}): CrumbStep[] {
  const step = (node: TreeNode): CrumbStep => ({ label: node.name, nodeId: node.nodeId });
  const top: CrumbStep = { label: "Library", nodeId: null, onSelect: floor ? onLeaveFloor : undefined };
  if (!floor) return [top, ...path.map(step)];
  const below = path.findIndex((node) => node.nodeId === floor.nodeId);
  // A folder reached through a reference lives outside the workspace: it
  // follows the workspace directly, so the reader still sees where they are.
  const within = below === -1 ? path.slice(-1).filter((node) => node.nodeId !== floor.nodeId) : path.slice(below + 1);
  const inside = [{ label: floor.label, nodeId: floor.nodeId }, ...within.map(step)];
  // A surface that cannot leave its workspace starts its path there.
  return onLeaveFloor ? [top, ...inside] : inside;
}
