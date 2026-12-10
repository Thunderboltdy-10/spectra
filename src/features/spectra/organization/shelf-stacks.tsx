"use client";

import { nodeObjectAttrs } from "./tree-client";
import { useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { Icon } from "@/components/icons";
import { OverflowMenu, type OverflowItem } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { ClassIdentity } from "../../../../shared/class-identity";
import { aiWorking } from "../artifacts/ai-working";
import { authoredSummary } from "../artifacts/registry";
import { useWorkPreview } from "../artifacts/use-work-previews";
import { WorkCardBody, workCardStyle } from "../components/work-card";
import { useAuthedArgs } from "../data/use-authed-args";
import { LibraryNote, nativeFormatOf, PickMark, pickable, presentNode, previewSource, workSourceOf, workType, type WorkPicking } from "./library-note";
import { relativeTime } from "./node-identity";
import { useShelfGather, type GatherDrop } from "./shelf-gather";
import { useStackLook } from "./library-view";
import type { TreeNode } from "./tree-client";
import { useShelfSelect } from "./shelf-selection";

/*
 * Stacks (LIBRARY.md, "Stacks"): works laid on one another on a shelf become
 * one card. Closed, it is a folder listing them, each name opening its work;
 * opened, the folder wipes away and the card underneath has a binder tab for
 * each work, so one press on a tab turns to that work. Nothing moves: each work still lives
 * where it was, and the stack is only how the shelf shows them.
 */

/** One place on a shelf: a work, or a stack led by its newest work. */
export type ShelfItem = { node: TreeNode; stack?: TreeNode[] };

/**
 * The shelf's work with each stack gathered at its newest work's place. A
 * stack's other works come whole from the server, so it shows complete even
 * when they are further down the shelf's pages.
 */
export function useShelfStacks(nodes: readonly TreeNode[]): ShelfItem[] {
  const stackIds = useMemo(
    () => [...new Set(nodes.flatMap((node) => (node.stackId ? [node.stackId] : [])))].sort(),
    [nodes],
  );
  const members = useQuery(api.workStacks.members, useAuthedArgs(stackIds.length ? { stackIds } : "skip"));
  return useMemo(() => {
    const whole = new Map((members ?? []).map((stack) => [stack.stackId, stack.nodes as TreeNode[]]));
    const seen = new Set<string>();
    const items: ShelfItem[] = [];
    for (const node of nodes) {
      if (!node.stackId) {
        items.push({ node });
        continue;
      }
      if (seen.has(node.stackId)) continue;
      seen.add(node.stackId);
      const stack = whole.get(node.stackId) ?? nodes.filter((other) => other.stackId === node.stackId);
      const rest = stack.filter((other) => other.nodeId !== node.nodeId);
      items.push(rest.length ? { node, stack: [node, ...rest] } : { node });
    }
    return items;
  }, [nodes, members]);
}

/** A shelf's cards, any of which can be laid on another to stack them. */
export function ShelfNotes({
  items,
  now,
  placeOf = () => null,
  whereOf = () => undefined,
  onOpen,
  onMenu,
  picking,
  onMoveInto,
}: {
  items: readonly ShelfItem[];
  now: number;
  /** The place whose colour a card wears; null keeps its kind's. */
  placeOf?: (node: TreeNode) => ClassIdentity | null;
  /** The place named at a card's foot. */
  whereOf?: (node: TreeNode) => string | undefined;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  picking?: WorkPicking;
  /** Moves a card into the workspace whose tile it was let go on. */
  onMoveInto?: (nodeId: string, placeId: string) => void;
}) {
  const gather = useMutation(api.workStacks.gather);
  const release = useMutation(api.workStacks.release);
  const drop = async ({ nodeId, ontoNodeId, intoPlaceId, fromStack }: GatherDrop) => {
    try {
      if (intoPlaceId) onMoveInto?.(nodeId, intoPlaceId);
      else if (ontoNodeId)
        await gather({ nodeId: nodeId as Id<"orgNodes">, ontoNodeId: ontoNodeId as Id<"orgNodes"> });
      else if (fromStack) await release({ nodeId: nodeId as Id<"orgNodes"> });
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "Could not stack these." }).message);
    }
  };
  const beginGather = useShelfGather((next) => void drop(next), !picking);
  const openOrPick = (node: TreeNode) => (picking && pickable(node) ? picking.toggle(node) : onOpen(node));

  return (
    <ul className="library-notes">
      {items.map((item) => {
        const stackable = item.node.kind === "work";
        return (
          <li
            key={item.stack ? `stack:${item.node.stackId}` : item.node.nodeId}
            data-shelf-item={stackable ? item.node.nodeId : undefined}
          >
            {item.stack ? (
              <LibraryStack
                nodes={item.stack}
                now={now}
                placeOf={placeOf}
                whereOf={whereOf}
                onOpen={openOrPick}
                onMenu={onMenu}
                picking={picking}
                onGather={beginGather}
                onRelease={(node, all) =>
                  void release({ nodeId: node.nodeId as Id<"orgNodes">, all }).catch((error) =>
                    toast.error(describeFailure(error, { fallback: "Could not take it out." }).message),
                  )
                }
              />
            ) : (
              <div
                data-shelf-drag={stackable ? undefined : item.node.nodeId}
                onPointerDown={
                  stackable
                    ? (event) => beginGather(event, item.node.nodeId, false)
                    : onMoveInto
                      ? (event) => beginGather(event, item.node.nodeId, false, true)
                      : undefined
                }
              >
                <LibraryNote
                  node={item.node}
                  place={placeOf(item.node)}
                  where={whereOf(item.node)}
                  now={now}
                  onOpen={openOrPick}
                  onMenu={onMenu}
                  picked={picking && pickable(item.node) ? picking.has(item.node) : undefined}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

type StackAction = "out" | "all";

function LibraryStack({
  nodes,
  now,
  placeOf,
  whereOf,
  onOpen,
  onMenu,
  picking,
  onGather,
  onRelease,
}: {
  nodes: TreeNode[];
  now: number;
  placeOf: (node: TreeNode) => ClassIdentity | null;
  whereOf: (node: TreeNode) => string | undefined;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  picking?: WorkPicking;
  onGather: ReturnType<typeof useShelfGather>;
  onRelease: (node: TreeNode, all?: boolean) => void;
}) {
  const [look, setLook] = useStackLook(nodes[0]!.stackId ?? nodes[0]!.nodeId);
  const open = look === "cards";
  const [activeId, setActiveId] = useState(nodes[0]!.nodeId);
  const active = nodes.find((node) => node.nodeId === activeId) ?? nodes[0]!;
  const type = workType(active);
  const card = useRef<HTMLDivElement>(null);
  const preview = useWorkPreview(previewSource(active), card);
  const picked = picking && pickable(active) ? picking.has(active) : undefined;
  const shelfPick = useShelfSelect(active);
  const options: OverflowItem<StackAction>[] = [
    { key: "out", label: `Take “${active.name}” out`, icon: "arrowUp" },
    { key: "all", label: "Unstack all", icon: "layers" },
  ];

  return (
    <div
      ref={card}
      className="work-card work-stack"
      data-open={open || undefined}
      data-work-card={type}
      data-work-source={workSourceOf(active)}
      {...nodeObjectAttrs(active)}
      data-picking={picking ? true : undefined}
      data-picked={picked || undefined}
      style={workCardStyle(type, placeOf(active)?.ink, active.name, nativeFormatOf(active))}
      onPointerDown={(event) => onGather(event, active.nodeId, true)}
    >
      <div className="work-stack-tabs">
        <div role="tablist" aria-label={`Stack of ${nodes.length} works`} className="work-stack-tab-strip" inert={!open}>
          {nodes.map((node, index) => {
            const meta = presentNode(node);
            return (
              <button
                key={node.nodeId}
                type="button"
                role="tab"
                aria-selected={node === active}
                title={node.name}
                className="work-card-tab work-stack-tab"
                style={{ ...workCardStyle(workType(node), placeOf(node)?.ink, node.name, nativeFormatOf(node)), "--tab-index": index } as React.CSSProperties}
                onClick={() => setActiveId(node.nodeId)}
              >
                <Icon name={meta.glyph} size={12} />
                <span className="work-stack-tab-name">{node.name}</span>
              </button>
            );
          })}
        </div>
        <span data-stack-menu className="work-stack-options" inert={!open}>
          {/* Back to the folder in one press, as the folder's tab opens it in one. */}
          <button
            type="button"
            className="work-stack-fold"
            aria-label={`Show the ${nodes.length} works as a folder`}
            title="Show as a folder"
            onClick={() => setLook("folder")}
          >
            <Icon name="folder" size={12} />
            {nodes.length}
          </button>
          <OverflowMenu<StackAction>
            label="Stack options"
            size={24}
            items={options}
            onSelect={(key) => onRelease(active, key === "all")}
            triggerClassName="work-stack-more-trigger"
          />
        </span>
      </div>
      <button
        type="button"
        aria-label={active.name}
        aria-pressed={picked ?? (shelfPick.selected || undefined)}
        {...shelfPick.attrs}
        data-picked={picked || shelfPick.selected || undefined}
        data-life-launch
        className="work-stack-face"
        inert={!open}
        onClick={(event) => shelfPick.click(event) || onOpen(active)}
        onContextMenu={(event) => onMenu(event, active)}
      >
        <WorkCardBody
          bare
          type={type}
          title={active.name}
          nativeFormat={nativeFormatOf(active)}
          preview={preview}
          summary={authoredSummary(active.source?.blueprintKey, active.source?.summary)}
          place={whereOf(active)}
          when={relativeTime(active.activityAt, now)}
          live={aiWorking(active.source)}
        />
        {picked !== undefined ? <PickMark /> : null}
      </button>
      <StackFolder nodes={nodes} now={now} open={open} onOpenCards={() => setLook("cards")} onPick={onOpen} />
    </div>
  );
}

/**
 * What a stack is called on its folder: the words most of its works' names
 * begin with ("Germany Fiscal Expansion"), or else its newest work's name.
 * A stack has no name of its own to keep, so it is never asked for one.
 */
export function stackName(nodes: readonly TreeNode[]) {
  const words = nodes.map((node) => node.name.trim().split(/\s+/));
  let best: string[] = [];
  for (const own of words) {
    for (let length = own.length; length >= 2; length--) {
      const lead = own.slice(0, length).join(" ").toLowerCase();
      const sharing = words.filter((other) => other.slice(0, length).join(" ").toLowerCase() === lead).length;
      if (sharing >= 2 && sharing * 2 >= nodes.length) {
        if (length > best.length) best = own.slice(0, length);
        break;
      }
    }
  }
  return best.length ? best.join(" ").replace(/[\s,:;\-–—]+$/, "") : nodes[0]?.name ?? "Stack";
}

/**
 * The folder a stack rests in, the same folder a named one is: a tab, its
 * newest works peeking over the edge by name (each opens its work), and its
 * name and count on the front. A press on the front, or its tab, opens the
 * folder into cards; the folder button beside the cards' tabs puts them back.
 * Which of the two a stack shows is remembered on this device.
 */
function StackFolder({
  nodes,
  now,
  open,
  onOpenCards,
  onPick,
}: {
  nodes: TreeNode[];
  now: number;
  open: boolean;
  onOpenCards: () => void;
  onPick: (node: TreeNode) => void;
}) {
  const latest = Math.max(...nodes.map((node) => node.activityAt ?? 0));
  return (
    <div className="work-stack-cover" inert={open} onClick={onOpenCards}>
      <button
        type="button"
        className="work-stack-folder-tab"
        aria-label={`Open the stack of ${nodes.length} works as cards`}
        title="Show as cards"
        onClick={(event) => {
          event.stopPropagation();
          onOpenCards();
        }}
      >
        <Icon name="folder" size={12} />
        Folder
      </button>
      <ul className="work-stack-sheets" aria-label="Artifacts in this stack">
        {nodes.slice(0, 3).map((node, index) => (
          <li key={node.nodeId} style={{ ...workCardStyle(workType(node), null, node.name, nativeFormatOf(node)), "--sheet-index": index } as React.CSSProperties}>
            <button
              type="button"
              data-life-launch
              title={`Open ${node.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onPick(node);
              }}
            >
              <Icon name={presentNode(node).glyph} size={12} />
              <span>{node.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="work-stack-folder-front">
        <span className="folder-card-name">{stackName(nodes)}</span>
        <span className="folder-card-meta">
          {nodes.length} items<span aria-hidden> · </span>
          {relativeTime(latest, now)}
        </span>
      </div>
    </div>
  );
}
