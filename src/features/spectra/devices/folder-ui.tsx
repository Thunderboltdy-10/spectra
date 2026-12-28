"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { Icon, type IconName } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import type { LocalDeviceRequest } from "./actions";
import { DeviceFolderBrowser } from "./device-folder-browser";
import type { FolderView } from "./devices-model";
import { FolderDetails } from "./folder-details";
import { useHub } from "./hub-context";
import { officeApp, type HubPlace } from "./hub-model";
import { PlaceInMenu } from "./place-in-menu";
import { SyncSettingsDialog } from "../sync/sync-settings";
import { EMPTY_BACKLOG, files as fileCount, type FolderBacklog, type SyncBacklog } from "./sync-backlog";

/*
 * The pieces a synced folder, file or notebook is made of, shared by Overview
 * and Files so it looks and behaves the same in both: its drawing, what is
 * still on its way, its one menu, and what is inside it.
 */

const APP_ICON: Record<string, IconName> = { Word: "word", PowerPoint: "powerpoint", Excel: "excel" };

/** The glyph a synced thing wears in a list. */
export function folderIcon(folder: FolderView): IconName {
  if (folder.kind === "onenote") return "onenote";
  if (folder.kind === "file") return APP_ICON[officeApp(folder.name) ?? ""] ?? "document";
  return "folder";
}

const FRONT = "M4 17.5a2 2 0 0 1 2-2h28a2 2 0 0 1 2 2v12a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z";

/** A folder drawn in its ink; while it syncs, it fills as its files arrive. */
export function FolderArt({ folder, size = 40 }: { folder: FolderView; size?: number }) {
  if (folder.kind === "file" || folder.kind === "onenote")
    return (
      <span className="folder-art" aria-hidden style={{ width: size, height: size }}>
        <Icon name={folderIcon(folder)} size={Math.round(size * 0.72)} />
      </span>
    );
  const progress = folder.progress && folder.progress.synced < folder.progress.total ? folder.progress.synced / Math.max(1, folder.progress.total) : 1;
  return (
    <span className="folder-art" aria-hidden style={{ width: size, height: size, "--filled": progress } as CSSProperties}>
      <svg viewBox="0 0 40 40" width={size} height={size}>
        <path className="folder-art-back" d="M4 12.5a3 3 0 0 1 3-3h8.1a3 3 0 0 1 2.2 1l2 2.2H33a3 3 0 0 1 3 3V20H4z" />
        <path className="folder-art-front" d={FRONT} />
        <path className="folder-art-fill" d={FRONT} />
      </svg>
    </span>
  );
}

const named = (list: FolderBacklog[keyof FolderBacklog]) =>
  list.slice(0, 6).map((file) => file.path.split("/").pop() || file.path).join(", ") + (list.length > 6 ? ", and more" : "");

/** What is still on its way, in one row of small marks beside the folder's state. */
export function WaitingPills({ backlog, computer, single }: { backlog: FolderBacklog; computer: string; single: boolean }) {
  const down = backlog.toComputer.length;
  const up = backlog.toSpectra.length;
  const both = backlog.conflict.length;
  const failed = backlog.problem.length;
  if (!down && !up && !both && !failed) return null;
  const chip = (way: string, icon: IconName, count: number, label: string, list: FolderBacklog[keyof FolderBacklog]) => (
    <span className="folder-pill" data-way={way} title={single ? label : `${label}: ${named(list)}`} aria-label={label} role="img">
      <Icon name={icon} size={11} />
      {single ? null : <span>{count}</span>}
    </span>
  );
  return (
    <span className="folder-pills" aria-label="Still to sync" role="group">
      {up ? chip("up", "arrowUp", up, `${single ? "Edits" : fileCount(up)} on the way to Spectra`, backlog.toSpectra) : null}
      {down ? chip("down", "arrowDown", down, `${single ? "Spectra's edits" : fileCount(down)} on the way to ${computer}`, backlog.toComputer) : null}
      {both ? chip("both", "compare", both, `${single ? "Edited" : fileCount(both)} in both places, open in Spectra to resolve`, backlog.conflict) : null}
      {failed ? chip("stuck", "problem", failed, single ? "Couldn't sync" : `${fileCount(failed)} couldn't sync`, backlog.problem) : null}
    </span>
  );
}

/** How a folder's sync is going, short enough for one line. */
export function folderState(folder: FolderView) {
  if (folder.paused) return "Paused";
  const progress = folder.progress;
  if (progress && progress.synced < progress.total) return `${folder.label}, ${progress.synced.toLocaleString()} of ${progress.total.toLocaleString()}`;
  if (folder.kind === "file" || folder.tone === "attention" || !folder.detail || folder.detail.length > 28) return folder.label;
  return `${folder.label}, ${folder.detail}`;
}

/** Where it stands in Spectra, in words. */
export function placeWords(place: HubPlace | undefined) {
  if (!place) return "Arriving in Spectra";
  return place.workspace ? `In ${place.workspace.title}` : "In your Library";
}

/**
 * Everything that can be done with it, always behind the same three dots:
 * open it in the Library, put it somewhere, sync it, pause it, stop it.
 */
export function FolderMenu({
  folder,
  place,
  act,
  busy,
  onAction,
}: {
  folder: FolderView;
  place?: HubPlace;
  /** Its computer is this one and connected, so it can be changed. */
  act: boolean;
  busy: string | null;
  onAction: (request: LocalDeviceRequest) => void;
}) {
  const hub = useHub();
  const [placing, setPlacing] = useState(false);
  const [settings, setSettings] = useState(false);
  const nodeId = place?.nodeId ?? folder.rootNodeId;
  const working = busy?.endsWith(`:${folder.id}`) ?? false;
  if (!nodeId && !act) return null;
  const noun = folder.kind === "onenote" ? "notebook" : folder.kind === "file" ? "file" : "folder";
  const run = (action: LocalDeviceRequest["action"]) => onAction({ action, grantId: folder.id });
  return (
    <PlaceInMenu items={nodeId ? [{ nodeId, name: folder.name }] : []} skip={new Set(nodeId ? [nodeId] : [])} opened={placing} onOpened={setPlacing}>
      <span className="folder-menu">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton icon={working ? <Icon name="syncing" size={16} animate /> : "more"} label={`More for ${folder.name}`} size="compact" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(event) => (placing || settings ? event.preventDefault() : undefined)}>
            {nodeId ? (
              <>
                <DropdownMenuItem asChild>
                  <Link href={`/library?nodeId=${nodeId}`}>
                    <Icon name="library" size={16} />
                    Open in Library
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => window.setTimeout(() => setPlacing(true), 0)}>
                  <Icon name="layers" size={16} />
                  Put in a workspace…
                </DropdownMenuItem>
              </>
            ) : null}
            {act ? (
              <>
                {nodeId ? <DropdownMenuSeparator /> : null}
                {folder.paused ? null : (
                  <DropdownMenuItem disabled={working} onSelect={() => run("retry_folder")}>
                    <Icon name="syncing" size={16} />
                    {folder.tone === "attention" ? "Try again" : "Sync now"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem disabled={working} onSelect={() => run(folder.paused ? "resume_folder" : "pause_folder")}>
                  <Icon name={folder.paused ? "play" : "pause"} size={16} />
                  {folder.paused ? "Resume syncing" : "Pause syncing"}
                </DropdownMenuItem>
                {folder.rootNodeId && folder.kind !== "onenote" ? (
                  <DropdownMenuItem onSelect={() => window.setTimeout(() => setSettings(true), 0)}>
                    <Icon name="settings" size={16} />
                    Sync settings…
                  </DropdownMenuItem>
                ) : null}
                {folder.kind === "onenote" && hub.here?.onenote?.available ? (
                  <DropdownMenuItem onSelect={() => hub.openNotebooks(folder.name)}>
                    <Icon name="onenote" size={16} />
                    Choose sections and pages…
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem className="text-[var(--danger)]" disabled={working} onSelect={() => run("remove_folder")}>
                  <Icon name="remove" size={16} />
                  Stop syncing this {noun}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <SyncSettingsDialog nodeId={settings ? folder.rootNodeId ?? null : null} onClose={() => setSettings(false)} />
      </span>
    </PlaceInMenu>
  );
}

const LEFT_OUT_REASON: Record<string, string> = {
  "too-large": "Over 100 MB",
  excluded: "Left out in Settings",
  ignored: "You chose Not now",
  waiting: "Waits for you to bring it in",
  unsupported: "Its name or type can't sync",
};
const reasonWords = (reason: string) => LEFT_OUT_REASON[reason] ?? reason.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** The files a folder keeps on the computer, and why; folded until asked for. */
function LeftOut({ items }: { items: Array<{ path: string; reason: string }> }) {
  const [open, setOpen] = useState(false);
  const shown = items.slice(0, 12);
  return (
    <div className="folder-left">
      <button type="button" className="folder-left-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={13} />
        {items.length === 1 ? "1 file stays on the computer only" : `${items.length} files stay on the computer only`}
      </button>
      {open ? (
        <ul>
          {shown.map((item) => (
            <li key={item.path}>
              <span className="folder-left-path">{item.path}</span>
              <span className="folder-left-reason">{reasonWords(item.reason)}</span>
            </li>
          ))}
          {items.length > shown.length ? <li className="folder-left-reason">And {items.length - shown.length} more.</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

/** Opened: where it is on the computer, its rule for new files, and what is in it. No frame of its own. */
export function FolderInside({
  folder,
  computer,
  backlog,
  left = [],
}: {
  folder: FolderView;
  /** "this computer", or the other computer's name. */
  computer: string;
  backlog?: SyncBacklog;
  left?: Array<{ path: string; reason: string }>;
}) {
  return (
    <div className="folder-inside">
      <FolderDetails folder={folder} computer={computer} />
      {left.length ? <LeftOut items={left} /> : null}
      {folder.rootNodeId && folder.kind !== "file" ? (
        <DeviceFolderBrowser
          key={folder.rootNodeId}
          rootNodeId={folder.rootNodeId}
          name={folder.name}
          backlog={backlog?.byFolder.get(folder.id) ?? EMPTY_BACKLOG}
          waiting={backlog?.byWork}
          computer={computer}
        />
      ) : folder.kind !== "file" ? (
        <p className="device-browser-quiet">Its files show up here as they sync.</p>
      ) : null}
    </div>
  );
}
