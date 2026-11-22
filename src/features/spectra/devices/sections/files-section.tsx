"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { DeviceFolderBrowser } from "../device-folder-browser";
import type { DeviceView, FolderView } from "../devices-model";
import { FolderDetails } from "../folder-details";
import { useHub } from "../hub-context";
import type { HubPlace } from "../hub-model";
import { PlaceInMenu } from "../place-in-menu";
import { EMPTY_BACKLOG } from "../sync-backlog";
import { inkStyle } from "./queue-ui";

type View = "computer" | "workspace";

const NOT_INCLUDED_REASON: Record<string, string> = {
  "too-large": "Over 100 MB",
  excluded: "Left out in Settings",
  ignored: "You chose Not now",
  waiting: "Waits for you to bring it in",
  unsupported: "Its name or type can't sync",
};
const reasonWords = (reason: string) => NOT_INCLUDED_REASON[reason] ?? reason.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/*
 * Files (PLAN.md): every synced folder and file, as a list that reads at a
 * glance, by computer or by where it sits in Spectra. Each row says where it
 * lives in the Library and can be put somewhere else, opened, synced now,
 * paused, set differently or stopped.
 */
export function FilesSection() {
  const hub = useHub();
  const [view, setView] = useState<View>(hub.focus.group === "workspace" ? "workspace" : "computer");
  const devices = useMemo(() => [...(hub.here ? [hub.here] : []), ...hub.model.others], [hub.here, hub.model.others]);
  const total = devices.reduce((sum, device) => sum + device.folders.length, 0);
  const unsorted = devices.flatMap((device) => device.folders.filter((folder) => !hub.places.get(folder.id)?.workspace));
  const live = Boolean(hub.here?.live);

  return (
    <div className="hub-files">
      <div className="hub-activity-bar">
        <div className="hub-segments" role="radiogroup" aria-label="Group by">
          <button type="button" role="radio" aria-checked={view === "computer"} className="hub-segment" onClick={() => setView("computer")}>
            <Icon name="devices" size={13} />
            By computer
          </button>
          <button type="button" role="radio" aria-checked={view === "workspace"} className="hub-segment" onClick={() => setView("workspace")}>
            <Icon name="layers" size={13} />
            By workspace
            {unsorted.length ? <span className="hub-segment-count">{unsorted.length}</span> : null}
          </button>
        </div>
        {live ? (
          <div className="hub-files-add">
            <Button variant="ghost" size="sm" disabled={hub.busy === "add_folder"} onClick={() => void hub.act({ action: "add_folder" })}>
              <Icon name="add" size={15} />
              Add a folder
            </Button>
            <Button variant="ghost" size="sm" disabled={hub.busy === "add_files"} onClick={() => void hub.act({ action: "add_files" })}>
              <Icon name="document" size={15} />
              Add files
            </Button>
          </div>
        ) : null}
      </div>

      {!total ? (
        <div className="hub-empty">
          <Icon name="folder" size={22} />
          <p className="hub-empty-title">Nothing syncs yet</p>
          <p className="hub-empty-about">
            {live ? "Add a folder or a few files from this computer and they show up in your Library." : "Connect this computer from Overview, then add a folder."}
          </p>
          {!live ? (
            <Button variant="primary" size="sm" onClick={() => hub.go("overview")}>
              Go to Overview
            </Button>
          ) : null}
        </div>
      ) : view === "computer" ? (
        devices
          .filter((device) => device.folders.length)
          .map((device) => (
            <section key={device.id ?? "this"} className="hub-files-group" aria-label={device.name}>
              <header className="hub-files-group-head">
                <span aria-hidden className="device-card-light" data-tone={device.tone} />
                <h2 className="hub-files-group-title">{device.name}</h2>
                <span className="hub-files-group-sub">
                  {device.isThisComputer ? "This computer" : device.online ? "On" : "Off"}, {device.folders.length === 1 ? "1 item" : `${device.folders.length} items`}
                </span>
              </header>
              <FileRows device={device} folders={device.folders} />
            </section>
          ))
      ) : (
        <ByWorkspace devices={devices} />
      )}
    </div>
  );
}

function ByWorkspace({ devices }: { devices: DeviceView[] }) {
  const hub = useHub();
  const groups = new Map<string, { title: string; color?: string; rows: Array<{ device: DeviceView; folder: FolderView }> }>();
  for (const device of devices)
    for (const folder of device.folders) {
      const workspace = hub.places.get(folder.id)?.workspace;
      const key = workspace?.title ?? "";
      const group = groups.get(key) ?? { title: workspace?.title ?? "Not in a workspace yet", color: workspace?.color, rows: [] };
      group.rows.push({ device, folder });
      groups.set(key, group);
    }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  return (
    <>
      {ordered.map(([key, group]) => (
        <section key={key || "unsorted"} className="hub-files-group" data-unsorted={key === "" || undefined} aria-label={group.title}>
          <header className="hub-files-group-head">
            <Icon name={key ? "layers" : "inbox"} size={16} />
            <h2 className="hub-files-group-title">{group.title}</h2>
            <span className="hub-files-group-sub">
              {key ? (group.rows.length === 1 ? "1 item" : `${group.rows.length} items`) : "Put each where it belongs, or leave it in your Library."}
            </span>
          </header>
          {[...new Set(group.rows.map((row) => row.device))].map((device) => (
            <FileRows key={device.id ?? "this"} device={device} folders={group.rows.filter((row) => row.device === device).map((row) => row.folder)} showComputer />
          ))}
        </section>
      ))}
    </>
  );
}

function FileRows({ device, folders, showComputer }: { device: DeviceView; folders: FolderView[]; showComputer?: boolean }) {
  const hub = useHub();
  const [open, setOpen] = useState<string | null>(hub.focus.folder ?? null);
  const [details, setDetails] = useState<string | null>(null);
  const mounts = hub.local.status?.mounts ?? [];
  return (
    <ul className="hub-file-list">
      {folders.map((folder) => {
        const place = hub.places.get(folder.id);
        const mount = device.isThisComputer ? mounts.find((candidate) => candidate.id === folder.id) : undefined;
        const left = mount?.notIncluded ?? [];
        const backlog = hub.backlog.byFolder.get(folder.id) ?? EMPTY_BACKLOG;
        const waiting = backlog.toComputer.length + backlog.toSpectra.length;
        const isFile = folder.kind === "file";
        const expanded = open === folder.id;
        const computer = device.isThisComputer ? "this computer" : device.name;
        return (
          <Fragment key={folder.id}>
            <li className="hub-file" data-tone={folder.tone} data-open={expanded || undefined} style={inkStyle({ ink: hub.inks.get(folder.id) })}>
              <span aria-hidden className="hub-file-tab" />
              <button
                type="button"
                className="hub-file-main"
                aria-expanded={folder.rootNodeId && !isFile ? expanded : undefined}
                onClick={() => (folder.rootNodeId && !isFile ? setOpen(expanded ? null : folder.id) : setDetails(details === folder.id ? null : folder.id))}
              >
                <Icon name={isFile ? "document" : folder.kind === "onenote" ? "notebook" : "folder"} size={18} />
                <span className="min-w-0">
                  <span className="hub-file-name">{folder.name}</span>
                  <span className="hub-file-path">
                    {folder.path && folder.path !== folder.name ? folder.path : null}
                    {showComputer ? `${folder.path && folder.path !== folder.name ? ", " : ""}${device.name}` : null}
                  </span>
                </span>
              </button>
              <span className="hub-file-place">
                <PlaceWord place={place} />
              </span>
              <span className="hub-file-state" data-tone={folder.tone}>
                {folder.syncing || folder.tone === "busy" ? <Icon name="syncing" size={13} animate /> : null}
                {folder.paused ? "Paused" : waiting ? `${waiting} waiting` : folder.label}
                {left.length ? <span className="hub-file-left"> · {left.length} left out</span> : null}
              </span>
              <span className="hub-file-actions">
                {place ? (
                  <Link href={isFile ? `/library?nodeId=${place.nodeId}` : `/library?nodeId=${place.nodeId}`} className="hub-icon-link" aria-label={`Open ${folder.name} in your Library`} title="Open in Library">
                    <Icon name="openFull" size={15} />
                  </Link>
                ) : null}
                {place || folder.rootNodeId ? (
                  <PlaceInMenu items={[{ nodeId: place?.nodeId ?? folder.rootNodeId!, name: folder.name }]} skip={new Set([place?.nodeId ?? folder.rootNodeId!])}>
                    <Button variant="ghost" size="sm" className="hub-action-xs">
                      Put in…
                    </Button>
                  </PlaceInMenu>
                ) : null}
                {folder.actionable && !folder.paused ? (
                  <IconButton icon="syncing" label={`Sync ${folder.name} now`} size="compact" disabled={hub.busy !== null} onClick={() => void hub.act({ action: "retry_folder", grantId: folder.id })} />
                ) : null}
                {folder.actionable ? (
                  <IconButton
                    icon={folder.paused ? "play" : "pause"}
                    label={folder.paused ? `Resume ${folder.name}` : `Pause ${folder.name}`}
                    size="compact"
                    disabled={hub.busy !== null}
                    onClick={() => void hub.act({ action: folder.paused ? "resume_folder" : "pause_folder", grantId: folder.id })}
                  />
                ) : null}
                <IconButton icon="settings" label={`${folder.name} details`} size="compact" aria-expanded={details === folder.id} onClick={() => setDetails(details === folder.id ? null : folder.id)} />
                {folder.actionable ? (
                  <IconButton icon="trash" label={`Stop syncing ${folder.name}`} size="compact" disabled={hub.busy !== null} onClick={() => void hub.act({ action: "remove_folder", grantId: folder.id })} />
                ) : null}
              </span>
            </li>
            {details === folder.id ? (
              <li className="hub-file-extra">
                <FolderDetails folder={folder} computer={computer} />
                {left.length ? <NotIncluded items={left} /> : null}
              </li>
            ) : null}
            {expanded && folder.rootNodeId ? (
              <li className="hub-file-extra">
                <DeviceFolderBrowser
                  key={folder.rootNodeId}
                  rootNodeId={folder.rootNodeId}
                  name={folder.name}
                  onClose={() => setOpen(null)}
                  backlog={backlog}
                  waiting={hub.backlog.byWork}
                  computer={computer}
                />
              </li>
            ) : null}
          </Fragment>
        );
      })}
    </ul>
  );
}

function PlaceWord({ place }: { place: HubPlace | undefined }) {
  if (!place) return <span className="hub-quiet">Arriving</span>;
  if (!place.workspace)
    return (
      <Link href={`/library?nodeId=${place.nodeId}`} className="device-folder-place" data-unsorted>
        In your Library
      </Link>
    );
  return (
    <Link href={`/library?nodeId=${place.parentId ?? place.nodeId}`} className="device-folder-place">
      In {place.workspace.title}
      {place.parentName && place.parentName !== place.workspace.title ? ` › ${place.parentName}` : ""}
    </Link>
  );
}

function NotIncluded({ items }: { items: Array<{ path: string; reason: string }> }) {
  const shown = items.slice(0, 12);
  return (
    <div className="hub-left-out">
      <p className="hub-left-out-title">Left on the computer</p>
      <ul>
        {shown.map((item) => (
          <li key={item.path}>
            <span className="hub-left-out-path">{item.path}</span>
            <span className="hub-left-out-reason">{reasonWords(item.reason)}</span>
          </li>
        ))}
      </ul>
      {items.length > shown.length ? <p className="hub-quiet">And {items.length - shown.length} more.</p> : null}
    </div>
  );
}
