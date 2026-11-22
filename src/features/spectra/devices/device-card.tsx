"use client";

import { Fragment, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { DeviceFolderBrowser } from "./device-folder-browser";
import { FolderDetails } from "./folder-details";
import { OnenoteNotebooks } from "./onenote-notebooks";
import { PlaceInMenu } from "./place-in-menu";
import { useLifeArrival, useLifeDeparture, useLifeJoin } from "../life/use-life";
import type { LocalDeviceRequest } from "./actions";
import { timeAgo, type DeviceTone, type DeviceView, type FolderView } from "./devices-model";
import { EMPTY_BACKLOG, files as fileCount, type FolderBacklog, type SyncBacklog } from "./sync-backlog";
import { bridgeVersionOlder } from "../bridge/client";
import { FOLDER_INKS, type HubPlace } from "./hub-model";

export const TONE_GLYPH: Record<DeviceTone, IconName> = {
  ok: "done",
  busy: "syncing",
  paused: "pause",
  attention: "problem",
  offline: "offline",
};

const DEVICE_FIGURE = { bars: "[data-device-name], [data-device-meta]" };

/*
 * One computer on the hub's Overview: its name and whether it is connected,
 * the folders and files it keeps in sync as folders on the page (each saying
 * where it is in Spectra), and at its foot its health and its update. What is
 * on its way lives on the bridge band and in Activity; removing it and its
 * log live in Settings. Folder actions run on this computer only.
 */
export function DeviceCard({
  device,
  now,
  busy,
  fresh,
  lifeKey,
  onAction,
  onReconnect,
  downloadUrl,
  backlog,
  latestVersion,
  updateMessage,
  places,
}: {
  device: DeviceView;
  now: number;
  busy: string | null;
  /** Paired just now: the card forms where the pairing code was. */
  fresh: boolean;
  lifeKey: string;
  onAction: (request: LocalDeviceRequest) => void;
  /** Look for this computer's Bridge again and rejoin it; offered while it isn't connected. */
  onReconnect?: () => void;
  /** Where to get Bridge, offered while this computer's Bridge is not running. */
  downloadUrl?: string | null;
  /** What each folder still has to move, both ways. */
  backlog?: SyncBacklog;
  /** The newest published Bridge, to say when this one is older. */
  latestVersion?: string | null;
  /** What pressing Check for update said, shown beside the button. */
  updateMessage?: string;
  /** Where each folder or file stands in the Library, by its grant. */
  places?: ReadonlyMap<string, HubPlace>;
}) {
  const ref = useRef<HTMLElement>(null);
  const [browsing, setBrowsing] = useState<string | null>(null);
  const [notebooks, setNotebooks] = useState(false);
  useLifeArrival(ref, lifeKey, fresh ? "human" : undefined, DEVICE_FIGURE);
  useLifeJoin(ref, lifeKey);
  useLifeDeparture(ref, true, DEVICE_FIGURE, lifeKey);
  const local = device.isThisComputer && device.live;
  const older = !device.updateRequired && bridgeVersionOlder(device.version, latestVersion);
  const facts = [
    device.platformLabel,
    device.version ? `Spectra for desktop ${device.version}` : null,
    device.lastSyncAt ? `synced ${timeAgo(device.lastSyncAt, now)}` : null,
  ].filter(Boolean);
  const updateNote = updateMessage ?? device.updateNote;
  const manualUpdate = /too old|could not be installed/i.test(updateNote ?? "");

  return (
    <article
      ref={ref}
      data-device-row={device.isThisComputer ? "this" : "other"}
      data-device-key={device.isThisComputer ? "this" : (device.id ?? device.name)}
      data-tone={device.tone}
      aria-labelledby={`device-${lifeKey}`}
      className="device-card"
    >
      <header className="device-card-head">
        <span aria-hidden className="device-card-light" />
        <div className="min-w-0 flex-1">
          <h3 id={`device-${lifeKey}`} data-device-name className="device-card-name">
            {device.name}
          </h3>
          <p data-device-meta className="device-card-meta">
            <span className="font-medium text-[var(--text-primary)]">{device.label}.</span> {device.problem ?? device.detail}
          </p>
        </div>
        {device.isThisComputer ? <span className="device-card-here">This computer</span> : null}
      </header>

      <section aria-label={`Files and folders on ${device.name}`}>
        <ul className="device-folders">
          {device.folders.map((folder, index) => (
            <Fragment key={folder.id}>
              <FolderTile
                folder={folder}
                ink={FOLDER_INKS[index % FOLDER_INKS.length]!}
                local={local}
                busy={busy}
                onAction={onAction}
                browsing={browsing === folder.id}
                onBrowse={() => setBrowsing((current) => (current === folder.id ? null : folder.id))}
                backlog={backlog?.byFolder.get(folder.id) ?? EMPTY_BACKLOG}
                computer={device.isThisComputer ? "this computer" : device.name}
                place={places?.get(folder.id)}
              />
              {browsing === folder.id && folder.rootNodeId && folder.kind !== "file" ? (
                <DeviceFolderBrowser
                  key={folder.rootNodeId}
                  rootNodeId={folder.rootNodeId}
                  name={folder.name}
                  onClose={() => setBrowsing(null)}
                  backlog={backlog?.byFolder.get(folder.id) ?? EMPTY_BACKLOG}
                  waiting={backlog?.byWork}
                  computer={device.isThisComputer ? "this computer" : device.name}
                />
              ) : null}
            </Fragment>
          ))}
          {local ? (
            <li>
              <button type="button" className="device-folder-add" disabled={busy === "add_folder" || busy === "add_files"} onClick={() => onAction({ action: "add_folder" })}>
                <Icon name="add" size={16} />
                Add a folder
              </button>
            </li>
          ) : null}
          {local ? (
            <li>
              <button type="button" className="device-folder-add" disabled={busy === "add_folder" || busy === "add_files"} onClick={() => onAction({ action: "add_files" })}>
                <Icon name="document" size={16} />
                Add files
              </button>
            </li>
          ) : null}
          {local && device.onenote?.available && !notebooks ? (
            <li>
              <button type="button" className="device-folder-add" onClick={() => setNotebooks(true)}>
                <Icon name="notebook" size={16} />
                Add a OneNote notebook
              </button>
            </li>
          ) : null}
          {local && device.onenote?.available && notebooks ? <OnenoteNotebooks onClose={() => setNotebooks(false)} /> : null}
        </ul>
        {!device.folders.length && !local ? <p className="device-card-quiet">No files or folders yet.</p> : null}
        {!device.folders.length && local ? (
          <p className="device-card-quiet">
            Nothing syncs from this computer yet. Add a folder or files: anything synced here before comes back as it was.
          </p>
        ) : null}
        {!local ? (
          <p className="device-card-quiet">
            {device.isThisComputer ? "Connect this computer to change what syncs." : "Change what syncs in Spectra on that computer."}
          </p>
        ) : null}
      </section>

      {older || updateNote ? (
        <p className="device-card-update" role="status" data-problem={manualUpdate || undefined}>
          <Icon name={manualUpdate ? "problem" : "info"} size={14} />
          <span>
            {updateNote ??
              (device.isThisComputer
                ? `Spectra for desktop ${latestVersion} is out. Press Check for update to install it.`
                : `Spectra for desktop ${latestVersion} is out. On ${device.name}, choose Check for updates in the Spectra menu ${device.platformLabel.startsWith("Mac") ? "in the menu bar" : "near the clock"}.`)}
          </span>
        </p>
      ) : null}

      <footer className="device-card-foot">
        <span className="min-w-0 flex-[1_1_160px] truncate">
          {facts.join(", ")}
          {device.updateRequired ? ". Its Spectra for desktop is out of date." : "."}
        </span>
        {device.isThisComputer && (local || device.updateRequired) ? (
          <Button variant={device.updateRequired ? "primary" : "ghost"} size="sm" disabled={busy === "update"} onClick={() => onAction({ action: "update" })}>
            {busy === "update" ? "Checking…" : device.updateRequired ? "Update" : "Check for update"}
          </Button>
        ) : null}
        {device.isThisComputer && !local && !device.updateRequired && onReconnect ? (
          <Button variant="primary" size="sm" onClick={onReconnect}>
            Try again
          </Button>
        ) : null}
        {device.isThisComputer && (device.updateRequired || manualUpdate) && downloadUrl ? (
          <Button asChild variant="ghost" size="sm">
            <a href={downloadUrl} rel="noopener">
              <Icon name="download" size={16} />
              Download the new Spectra for desktop
            </a>
          </Button>
        ) : null}
        {device.isThisComputer && !local && !device.updateRequired && !manualUpdate && downloadUrl ? (
          <Button asChild variant="ghost" size="sm">
            <a href={downloadUrl} rel="noopener">
              <Icon name="download" size={16} />
              Download Spectra for desktop
            </a>
          </Button>
        ) : null}
      </footer>
    </article>
  );
}

/** One folder can stand in several workspaces; it still syncs once. */
/** A folder placed whole. */
function PlaceFolder({ nodeId, name }: { nodeId: string; name: string }) {
  return (
    <PlaceInMenu items={[{ nodeId, name }]} skip={new Set([nodeId])}>
      <IconButton icon="folder" label={`Add ${name} to a workspace or folder`} size="compact" />
    </PlaceInMenu>
  );
}

/** A file chosen alone, placed as the work it became once it has synced. */
function PlaceFile({ grantId, name }: { grantId: string; name: string }) {
  // Asked only when someone reaches for it: a page of files holds no subscriptions.
  const [wanted, setWanted] = useState(false);
  const found = useQuery(api.bridge.syncedNodes, useAuthedArgs(wanted ? { items: [{ grantId, relativePath: name }] } : "skip", "account"));
  const node = found?.[0];
  return (
    <PlaceInMenu items={node ? [{ nodeId: node.nodeId, name: node.name }] : []} emptyHint="This file is still syncing.">
      <IconButton
        icon="folder"
        label={`Add ${name} to a workspace or folder`}
        size="compact"
        onPointerEnter={() => setWanted(true)}
        onFocus={() => setWanted(true)}
      />
    </PlaceInMenu>
  );
}

const percent = (progress: { synced: number; total: number }) => Math.floor((progress.synced / Math.max(1, progress.total)) * 100);

function FolderTile({
  folder,
  ink,
  local,
  busy,
  onAction,
  browsing,
  onBrowse,
  backlog,
  computer,
  place,
}: {
  folder: FolderView;
  ink: string;
  local: boolean;
  busy: string | null;
  onAction: (request: LocalDeviceRequest) => void;
  browsing: boolean;
  onBrowse: () => void;
  backlog: FolderBacklog;
  /** "this computer", or the other computer's name. */
  computer: string;
  place?: HubPlace;
}) {
  const act = local && folder.actionable;
  const isFile = folder.kind === "file";
  const working = busy?.endsWith(`:${folder.id}`) ?? false;
  const progress = folder.progress && folder.progress.synced < folder.progress.total ? folder.progress : null;
  const where = folder.path === folder.name ? null : folder.path.slice(0, folder.path.length - folder.name.length).replace(/\s*›\s*$/, "");
  const [details, setDetails] = useState(false);
  return (
    <li className="device-folder" data-open={browsing || undefined} data-tone={folder.tone} data-paused={folder.paused || undefined} style={{ "--folder-ink": `var(${ink})` } as CSSProperties}>
      <span aria-hidden className="device-folder-tab" />
      <span className="device-folder-name" title={folder.path}>
        {folder.kind === "file" ? <Icon name="document" size={14} className="mr-1 inline-block" /> : null}
        {folder.name}
      </span>
      {where ? <span className="device-folder-where">in {where}</span> : null}
      <span className="device-folder-state">
        <Icon name={TONE_GLYPH[folder.tone]} size={13} />
        <span className="min-w-0 truncate">
          {folder.label}
          {folder.detail ? `, ${folder.detail}` : ""}
        </span>
      </span>
      {place ? <PlaceLine place={place} /> : null}
      {progress ? (
        <span className="device-folder-sync">
          <span className="device-folder-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.synced} aria-label={`${progress.synced} of ${progress.total} files`}>
            <span style={{ width: `${percent(progress)}%` }} />
          </span>
          <span className="device-folder-count">
            {progress.synced.toLocaleString()} of {progress.total.toLocaleString()}
          </span>
          {act && folder.syncing && !folder.paused ? (
            <button type="button" className="device-folder-cancel" disabled={working} onClick={() => onAction({ action: "pause_folder", grantId: folder.id })}>
              Cancel
            </button>
          ) : null}
        </span>
      ) : null}
      <SyncLanes backlog={backlog} computer={computer} single={isFile} />
      <span className="device-folder-links">
        {folder.rootNodeId && !isFile ? (
          <button type="button" className="device-folder-browse" aria-expanded={browsing} onClick={onBrowse}>
            {browsing ? "Hide files" : "See files"}
          </button>
        ) : null}
        <button type="button" className="device-folder-browse" aria-expanded={details} onClick={() => setDetails((open) => !open)}>
          {details ? "Hide details" : "Details"}
        </button>
      </span>
      {details ? <FolderDetails folder={folder} computer={computer} /> : null}
      {act || folder.rootNodeId || isFile ? (
        <span className="device-folder-actions" data-visible={working || undefined}>
          {isFile ? (
            <PlaceFile grantId={folder.id} name={folder.name} />
          ) : folder.rootNodeId ? (
            <PlaceFolder nodeId={folder.rootNodeId} name={folder.name} />
          ) : null}
          {act && !folder.paused ? (
            <IconButton
              icon="syncing"
              label={folder.tone === "attention" ? `Try ${folder.name} again` : `Sync ${folder.name} now`}
              size="compact"
              disabled={working}
              onClick={() => onAction({ action: "retry_folder", grantId: folder.id })}
            />
          ) : null}
          {act ? (
            <>
              <IconButton
                icon={folder.paused ? "play" : "pause"}
                label={folder.paused ? `Resume ${folder.name}` : `Pause ${folder.name}`}
                size="compact"
                pressed={folder.paused}
                disabled={working}
                onClick={() => onAction({ action: folder.paused ? "resume_folder" : "pause_folder", grantId: folder.id })}
              />
              <IconButton icon="trash" label={`Stop syncing ${folder.name}`} size="compact" disabled={working} onClick={() => onAction({ action: "remove_folder", grantId: folder.id })} />
            </>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}

/** Where it is in Spectra, as a link into the Library. */
function PlaceLine({ place }: { place: HubPlace }) {
  const where = place.workspace?.title ?? null;
  return (
    <Link href={`/library?nodeId=${place.nodeId}`} className="device-folder-place" data-unsorted={!where || undefined} title={place.parentName ? `In ${place.parentName}` : undefined}>
      <Icon name={where ? "layers" : "inbox"} size={12} />
      <span className="min-w-0 truncate">{where ? `In ${where}` : "Not in a workspace yet"}</span>
    </Link>
  );
}

/*
 * What is still on its way, as small marks: arrows each way, both-ways for
 * edits made in both places, a warning for what couldn't sync. The names are
 * in the tooltip; the queue in Activity has the rest.
 */
function SyncLanes({ backlog, computer, single }: { backlog: FolderBacklog; computer: string; single: boolean }) {
  const down = backlog.toComputer.length;
  const up = backlog.toSpectra.length;
  const both = backlog.conflict.length;
  const failed = backlog.problem.length;
  const names = (list: FolderBacklog[keyof FolderBacklog]) =>
    list.slice(0, 6).map((file) => file.path.split("/").pop() || file.path).join(", ") + (list.length > 6 ? ", and more" : "");
  if (!down && !up && !both && !failed) return null;
  const chip = (way: string, icon: IconName, count: number, label: string, list: FolderBacklog[keyof FolderBacklog]) => (
    <span className="device-folder-lane" data-way={way} title={single ? label : `${label}: ${names(list)}`} aria-label={label}>
      <Icon name={icon} size={12} />
      {single ? null : <span>{count}</span>}
    </span>
  );
  return (
    <span className="device-folder-lanes" aria-label="Still to sync">
      {up ? chip("up", "arrowUp", up, `${single ? "Edits" : fileCount(up)} on the way to Spectra`, backlog.toSpectra) : null}
      {down ? chip("down", "arrowDown", down, `${single ? "Spectra's edits" : fileCount(down)} on the way to ${computer}`, backlog.toComputer) : null}
      {both ? chip("both", "compare", both, `${single ? "Edited" : fileCount(both)} in both places, open in Spectra to combine`, backlog.conflict) : null}
      {failed ? chip("stuck", "problem", failed, single ? "Couldn't sync" : `${fileCount(failed)} couldn't sync`, backlog.problem) : null}
    </span>
  );
}
