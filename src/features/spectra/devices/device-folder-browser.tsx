"use client";

import { workClick } from "@/features/spectra/components/side-open";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { nodeIdentity } from "../organization/node-identity";
import { isPlaceNode, useTreeChildren, type TreeNode } from "../organization/tree-client";
import { PlaceInMenu, type Placeable } from "./place-in-menu";
import { BACKLOG_BADGE, type BacklogDirection, type BacklogFile, type FolderBacklog } from "./sync-backlog";

/** What placing a row means: a reference is placed as the thing it points at. */
function placeable(node: TreeNode): Placeable {
  return node.kind === "link" && node.target ? { nodeId: node.target.nodeId, name: node.target.name } : { nodeId: node.nodeId, name: node.name };
}

function sourceOf(node: TreeNode) {
  if (node.kind === "work") return node.sourceId;
  return node.kind === "link" && node.target?.kind === "work" ? node.target.sourceId : undefined;
}

/**
 * Inside a folder on a computer, as Spectra has it: the files listed plainly,
 * any of them chosen to go into a workspace or folder. A file that arrived with
 * a folder is the same kind of thing as one chosen on its own.
 */
export function DeviceFolderBrowser({
  rootNodeId,
  name,
  backlog,
  waiting,
  computer = "the computer",
}: {
  rootNodeId: string;
  name: string;
  /** What this folder still has to move, both ways. */
  backlog?: FolderBacklog;
  /** Per piece of work, the way it is still going. */
  waiting?: ReadonlyMap<string, BacklogDirection>;
  computer?: string;
}) {
  const [trail, setTrail] = useState<readonly Placeable[]>([{ nodeId: rootNodeId, name }]);
  const here = trail[trail.length - 1]!;
  const { nodes, status, loadMore } = useTreeChildren(here.nodeId, { sortKey: "name", direction: "asc", pageSize: 60, withoutThreads: true });
  const [picked, setPicked] = useState<ReadonlyMap<string, Placeable>>(new Map());
  const anchor = useRef<string | null>(null);
  const rows = useMemo(
    () => [...nodes.filter(isPlaceNode), ...nodes.filter((node) => !isPlaceNode(node))],
    [nodes],
  );
  const allPicked = rows.length > 0 && rows.every((node) => picked.has(placeable(node).nodeId));

  const toggle = (node: TreeNode, range: boolean) => {
    const item = placeable(node);
    const from = range && anchor.current ? rows.findIndex((row) => placeable(row).nodeId === anchor.current) : -1;
    const to = rows.indexOf(node);
    setPicked((current) => {
      const next = new Map(current);
      const on = !next.has(item.nodeId);
      if (from >= 0 && to >= 0) {
        for (const row of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) {
          const entry = placeable(row);
          if (on) next.set(entry.nodeId, entry);
          else next.delete(entry.nodeId);
        }
      } else if (on) next.set(item.nodeId, item);
      else next.delete(item.nodeId);
      return next;
    });
    anchor.current = item.nodeId;
  };
  const toggleAll = () =>
    setPicked((current) => {
      const next = new Map(current);
      for (const node of rows) {
        const entry = placeable(node);
        if (allPicked) next.delete(entry.nodeId);
        else next.set(entry.nodeId, entry);
      }
      return next;
    });

  return (
    <div className="device-browser" role="group" aria-label={`Files in ${name}`}>
      {backlog && trail.length === 1 ? <StillToSync backlog={backlog} computer={computer} /> : null}

      {trail.length > 1 ? (
        <nav aria-label="Folder path" className="device-browser-trail">
          {trail.map((step, index) => {
            const last = index === trail.length - 1;
            return (
              <span key={step.nodeId} className="flex min-w-0 items-center gap-1">
                {index ? <Icon name="chevronRight" size={12} className="shrink-0 text-[var(--text-tertiary)]" /> : null}
                {last ? (
                  <span aria-current="page" className="truncate font-medium text-[var(--text-primary)]">{step.name}</span>
                ) : (
                  <button type="button" className="truncate hover:text-[var(--text-primary)]" onClick={() => setTrail(trail.slice(0, index + 1))}>
                    {step.name}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      ) : null}

      {status === "LoadingFirstPage" ? (
        <p className="device-browser-quiet">Reading this folder</p>
      ) : !rows.length ? (
        <p className="device-browser-quiet">Nothing here yet. Files appear as they sync.</p>
      ) : (
        <>
          <label className="device-browser-all">
            <input type="checkbox" aria-label="Select everything here" checked={allPicked} onChange={toggleAll} />
            <span>{allPicked ? "All selected" : "Select all"}</span>
          </label>
          <ul className="device-browser-list">
            {rows.map((node) => {
              const item = placeable(node);
              const place = isPlaceNode(node);
              const source = sourceOf(node);
              const identity = nodeIdentity(node);
              const IdentityIcon = identity.icon;
              return (
                <li key={node.nodeId} className="device-browser-row" data-picked={picked.has(item.nodeId) || undefined}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${node.name}`}
                    checked={picked.has(item.nodeId)}
                    onChange={() => undefined}
                    onClick={(event) => toggle(node, event.shiftKey)}
                  />
                  <IdentityIcon size={15} className="shrink-0" style={{ color: identity.color }} aria-hidden />
                  {place ? (
                    <button type="button" className="device-browser-name" onClick={() => setTrail([...trail, item])}>
                      {node.name}
                    </button>
                  ) : source ? (
                    <Link href={`/library?artifactId=${source}`} onClick={workClick(source)} className="device-browser-name" title="Open in Spectra">
                      {node.name}
                    </Link>
                  ) : (
                    <button type="button" className="device-browser-name" onClick={(event) => toggle(node, event.shiftKey)}>
                      {node.name}
                    </button>
                  )}
                  {source && waiting?.get(source) ? <WaitingBadge direction={waiting.get(source)!} computer={computer} /> : null}
                  {place ? <Icon name="chevronRight" size={14} className="shrink-0 text-[var(--text-tertiary)]" /> : null}
                </li>
              );
            })}
          </ul>
          {status === "CanLoadMore" ? (
            <Button variant="ghost" size="sm" className="mt-1" onClick={() => loadMore(60)}>
              Show more
            </Button>
          ) : null}
        </>
      )}

      {picked.size ? (
        <div className="device-browser-foot">
          <span className="min-w-0 flex-1 truncate text-caption text-[var(--text-secondary)]">{picked.size} selected</span>
          <Button variant="ghost" size="sm" onClick={() => setPicked(new Map())}>
            Clear
          </Button>
          <PlaceInMenu
            items={[...picked.values()]}
            skip={new Set(trail.map((step) => step.nodeId))}
            onPlaced={() => setPicked(new Map())}
          >
            <Button variant="primary" size="sm">
              Put in a workspace…
            </Button>
          </PlaceInMenu>
        </div>
      ) : null}
    </div>
  );
}

function badgeLabel(direction: BacklogDirection, computer: string) {
  return direction === "toComputer" ? `Spectra's edits on the way to ${computer}` : BACKLOG_BADGE[direction].label;
}

function WaitingBadge({ direction, computer }: { direction: BacklogDirection; computer: string }) {
  const badge = BACKLOG_BADGE[direction];
  return (
    <span className="device-browser-waiting" data-way={direction} title={`${badgeLabel(direction, computer)}. ${badge.hint}`}>
      <Icon name={badge.icon} size={12} />
      <span className="sr-only">{badgeLabel(direction, computer)}</span>
    </span>
  );
}

/*
 * Everything in this folder still on its way, at any depth, as one line per
 * way it is going: so a file deep in a subfolder is seen without opening it.
 * The first names show at once; the rest open on a press. What each way means
 * is on hover. A folder that matches says nothing: its state already says so.
 */
function StillToSync({ backlog, computer }: { backlog: FolderBacklog; computer: string }) {
  const groups = ([
    ["conflict", backlog.conflict],
    ["problem", backlog.problem],
    ["toComputer", backlog.toComputer],
    ["toSpectra", backlog.toSpectra],
  ] as Array<[BacklogDirection, BacklogFile[]]>).filter(([, list]) => list.length);
  if (!groups.length) return null;
  return (
    <ul className="device-browser-backlog" aria-label="Still to sync">
      {groups.map(([direction, list]) => (
        <BacklogLine key={direction} direction={direction} list={list} computer={computer} />
      ))}
    </ul>
  );
}

function BacklogLine({ direction, list, computer }: { direction: BacklogDirection; list: BacklogFile[]; computer: string }) {
  const [open, setOpen] = useState(false);
  const badge = BACKLOG_BADGE[direction];
  const name = (file: BacklogFile) => file.path.split("/").pop() || file.path || "This file";
  const first = list.slice(0, 2);
  return (
    <li className="device-browser-backlog-line" data-way={direction}>
      <span className="device-browser-backlog-head">
        <span className="device-browser-backlog-mark" title={badge.hint}>
          <Icon name={badge.icon} size={12} />
        </span>
        <span className="device-browser-backlog-what" title={badge.hint}>
          {badgeLabel(direction, computer)}
        </span>
        <span className="device-browser-backlog-files">
          {first.map((file, index) => (
            <span key={file.workId}>
              {index ? ", " : null}
              <Link href={`/library?artifactId=${file.workId}`} onClick={workClick(file.workId)} title={file.path}>
                {name(file)}
              </Link>
            </span>
          ))}
        </span>
        {list.length > first.length ? (
          <button type="button" className="device-browser-backlog-more" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Fewer" : `${(list.length - first.length).toLocaleString()} more`}
          </button>
        ) : null}
      </span>
      {open ? (
        <ul className="device-browser-backlog-all">
          {list.slice(first.length, 40).map((file) => (
            <li key={file.workId} title={file.path}>
              <Link href={`/library?artifactId=${file.workId}`} onClick={workClick(file.workId)}>{file.path || "This file"}</Link>
            </li>
          ))}
          {list.length > 40 ? <li className="device-browser-backlog-rest">and {(list.length - 40).toLocaleString()} more</li> : null}
        </ul>
      ) : null}
    </li>
  );
}
