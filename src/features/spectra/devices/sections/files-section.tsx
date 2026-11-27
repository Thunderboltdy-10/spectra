"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { AddMenu } from "../add-menu";
import type { DeviceView, FolderView } from "../devices-model";
import { FolderArt, FolderInside, FolderMenu, WaitingPills } from "../folder-ui";
import { useHub } from "../hub-context";
import type { HubPlace } from "../hub-model";
import { PlaceInMenu } from "../place-in-menu";
import { EMPTY_BACKLOG } from "../sync-backlog";
import { inkStyle } from "./queue-ui";

type View = "computer" | "workspace";
type Row = { device: DeviceView; folder: FolderView };

/*
 * Files (PLAN.md): everything that syncs, as one list on the page, by computer
 * or by where it stands in Spectra. A row opens into what is inside it, in the
 * same list; where it stands is said on the row, and can be chosen there while
 * it is nowhere yet. The rest is behind its three dots.
 */
export function FilesSection() {
  const hub = useHub();
  const [view, setView] = useState<View>(hub.focus.group === "workspace" ? "workspace" : "computer");
  const devices = useMemo(() => [...(hub.here ? [hub.here] : []), ...hub.model.others], [hub.here, hub.model.others]);
  const rows = devices.flatMap((device) => device.folders.map((folder) => ({ device, folder })));
  const live = Boolean(hub.here?.live);

  if (!rows.length)
    return (
      <div className="hub-empty">
        <Icon name="folder" size={22} />
        <p className="hub-empty-title">Nothing syncs yet</p>
        <p className="hub-empty-about">
          {live ? "Add a folder or a few files from this computer and they show up in your Library." : "Connect this computer from Overview, then add a folder."}
        </p>
        {live ? (
          <AddMenu>
            <Button variant="primary" size="sm">
              <Icon name="add" size={15} />
              Add
            </Button>
          </AddMenu>
        ) : (
          <Button variant="primary" size="sm" onClick={() => hub.go("overview")}>
            Go to Overview
          </Button>
        )}
      </div>
    );

  return (
    <div className="hub-files">
      <Segmented
        label="Group by"
        value={view}
        onChange={setView}
        options={[
          { value: "computer", label: "By computer" },
          { value: "workspace", label: "By workspace" },
        ]}
        className="self-start"
      />
      {view === "computer"
        ? devices
            .filter((device) => device.folders.length)
            .map((device) => (
              <Group
                key={device.id ?? "this"}
                title={device.name}
                sub={device.isThisComputer ? "This computer" : device.online ? "On" : "Off"}
                rows={device.folders.map((folder) => ({ device, folder }))}
              />
            ))
        : byWorkspace(rows, hub.places).map((group) => (
            <Group key={group.title ?? ""} title={group.title ?? "General"} sub={group.title ? undefined : "Folders with no workspace of their own"} rows={group.rows} showComputer={devices.length > 1} />
          ))}
    </div>
  );
}

function byWorkspace(rows: Row[], places: ReadonlyMap<string, HubPlace>) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = places.get(row.folder.id)?.workspace?.title ?? "";
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([title, list]) => ({ title: title || null, rows: list }));
}

function Group({ title, sub, rows, showComputer }: { title: string; sub?: string; rows: Row[]; showComputer?: boolean }) {
  return (
    <section className="hub-files-group" aria-label={title}>
      <header className="hub-files-head">
        <h2 className="hub-heading">{title}</h2>
        {sub ? <span className="hub-quiet">{sub}</span> : null}
      </header>
      <ul className="hub-file-list">
        {rows.map((row) => (
          <FileRow key={row.folder.id} {...row} showComputer={showComputer} />
        ))}
      </ul>
    </section>
  );
}

function FileRow({ device, folder, showComputer }: Row & { showComputer?: boolean }) {
  const hub = useHub();
  const [open, setOpen] = useState(hub.focus.folder === folder.id);
  const place = hub.places.get(folder.id);
  const mount = device.isThisComputer ? hub.local.status?.mounts.find((candidate) => candidate.id === folder.id) : undefined;
  const left = mount?.notIncluded ?? [];
  const backlog = hub.backlog.byFolder.get(folder.id) ?? EMPTY_BACKLOG;
  const isFile = folder.kind === "file";
  const computer = device.isThisComputer ? "this computer" : device.name;
  const nodeId = place?.nodeId ?? folder.rootNodeId;
  const where = [folder.path && folder.path !== folder.name ? folder.path : null, showComputer ? device.name : null].filter(Boolean).join(", on ");
  // The same OneDrive, Dropbox or iCloud folder on another computer: one folder in Spectra, or maybe one.
  const twin = folder.sameAs
    ? `One folder with ${folder.sameAs.computer}`
    : folder.alsoOn
      ? `Also on ${folder.alsoOn}`
      : null;
  const name = (
    <>
      <FolderArt folder={folder} size={28} />
      <span className="min-w-0">
        <span className="hub-file-name">{folder.name}</span>
        {where ? (
          <span className="hub-file-path" title={where}>
            {where}
          </span>
        ) : null}
        {twin ? (
          <span className="hub-file-twin" data-linked={folder.sameAs ? "" : undefined}>
            <Icon name={folder.sameAs ? "link" : "devices"} size={12} />
            {twin}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <li className="hub-file" data-tone={folder.tone} data-paused={folder.paused || undefined} data-open={open || undefined} style={inkStyle({ ink: hub.inks.get(folder.id) })}>
      <div className="hub-file-row">
        {isFile ? (
          nodeId ? (
            <Link href={`/library?nodeId=${nodeId}`} className="hub-file-main">
              <span className="hub-file-twist" />
              {name}
            </Link>
          ) : (
            <span className="hub-file-main">
              <span className="hub-file-twist" />
              {name}
            </span>
          )
        ) : (
          <button type="button" className="hub-file-main" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="hub-file-twist">
              <Icon name="chevronRight" size={14} />
            </span>
            {name}
          </button>
        )}
        <span className="hub-file-place">
          {place?.workspace ? (
            <Link href={`/library?nodeId=${place.parentId ?? place.nodeId}`} className="hub-file-in">
              {place.workspace.title}
              {place.parentName && place.parentName !== place.workspace.title ? ` › ${place.parentName}` : ""}
            </Link>
          ) : nodeId ? (
            <PlaceInMenu items={[{ nodeId, name: folder.name }]} skip={new Set([nodeId])}>
              <button type="button" className="hub-file-put">
                Put in a workspace
              </button>
            </PlaceInMenu>
          ) : (
            <span className="hub-quiet">Arriving in Spectra</span>
          )}
        </span>
        <span className="hub-file-state">
          {folder.syncing || folder.tone === "busy" ? <Icon name="syncing" size={13} animate /> : null}
          <span className="min-w-0 truncate">{folder.paused ? "Paused" : folder.label}</span>
          <WaitingPills backlog={backlog} computer={computer} single={isFile} />
        </span>
        <FolderMenu folder={folder} place={place} act={folder.actionable} busy={hub.busy} onAction={(request) => void hub.act(request)} />
      </div>
      {open && !isFile ? <FolderInside folder={folder} computer={computer} backlog={hub.backlog} left={left} /> : null}
    </li>
  );
}
