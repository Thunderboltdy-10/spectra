"use client";

import { Fragment, useRef, useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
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
import { bridgeVersionOlder, type BridgeSyncLogEntry } from "../bridge/client";

export const TONE_GLYPH: Record<DeviceTone, IconName> = {
  ok: "done",
  busy: "syncing",
  paused: "pause",
  attention: "problem",
  offline: "offline",
};

/** The folders on a computer take the desk's inks in turn, so each reads as its own. */
const FOLDER_INKS = ["--ink-blue", "--ink-green", "--ink-orange", "--ink-violet", "--ink-red", "--ink-yellow"];
const DEVICE_FIGURE = { bars: "[data-device-name], [data-device-meta]" };

/*
 * One computer, whole (DEVICES.md): its name and whether it is connected, the
 * folders it keeps in sync as folders on the page, the Office files open
 * there, and at its foot its health, its Bridge and removing it. Folder
 * actions run on this computer only; for another computer the card says so.
 */
export function DeviceCard({
  device,
  now,
  busy,
  fresh,
  lifeKey,
  onAction,
  onRemove,
  onReconnect,
  downloadUrl,
  backlog,
  latestVersion,
  updateMessage,
}: {
  device: DeviceView;
  now: number;
  busy: string | null;
  /** Paired just now: the card forms where the pairing code was. */
  fresh: boolean;
  lifeKey: string;
  onAction: (request: LocalDeviceRequest) => void;
  onRemove: () => void;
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
            Nothing syncs from this computer yet. Folders synced here before come back when you add them again: each file finds the artifact it already has, so nothing comes in twice.
          </p>
        ) : null}
        {!local ? (
          <p className="device-card-quiet">
            {device.isThisComputer ? "Connect this computer to change what syncs." : "Change what syncs in Spectra on that computer."}
          </p>
        ) : null}
      </section>

      {device.officeFiles.length ? (
        <section aria-label="Open in Office" className="mt-5">
          <h4 className="device-card-subhead">Open in Office now</h4>
          <ul className="space-y-1">
            {device.officeFiles.map((file) => (
              <li key={`${file.folder}/${file.name}`} className="flex items-center gap-2 text-caption text-[var(--text-secondary)]">
                <Icon name="document" size={14} />
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                <span className="shrink-0 truncate text-micro text-[var(--text-tertiary)]">{file.folder}</span>
              </li>
            ))}
          </ul>
          <p className="device-card-quiet">Spectra syncs them when you save.</p>
        </section>
      ) : null}

      {device.isThisComputer && device.syncLog.length ? <SyncActivity entries={device.syncLog} now={now} /> : null}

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
        {local ? (
          <Button variant="ghost" size="sm" disabled={busy === "show_logs"} onClick={() => onAction({ action: "show_logs" })}>
            Show logs
          </Button>
        ) : null}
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
        {device.id ? (
          <Button variant="ghost" size="sm" className="text-[var(--danger)]" onClick={onRemove}>
            {device.isThisComputer ? "Remove this device" : `Remove ${device.name}`}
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
      <FolderTwin folder={folder} />
      {progress ? (
        <span className="device-folder-sync">
          <span className="device-folder-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.synced} aria-label={`${progress.synced} of ${progress.total} files`}>
            <span style={{ width: `${percent(progress)}%` }} />
          </span>
          <span className="device-folder-count">
            {percent(progress)}%, {fileCount(progress.total - progress.synced)} left to bring into Spectra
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
          {act && folder.tone === "attention" ? (
            <IconButton icon="syncing" label={`Retry ${folder.name}`} size="compact" disabled={working} onClick={() => onAction({ action: "retry_folder", grantId: folder.id })} />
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

/*
 * The same folder on two computers (OneDrive, Dropbox or iCloud keep it on
 * both). Found by its path, it is one folder already; at different paths, a
 * shared name is the hint, and linking makes it one: duplicates brought in
 * from both go to the Trash.
 */
function FolderTwin({ folder }: { folder: FolderView }) {
  const link = useMutation(api.bridgeSync.linkSameFolder);
  const unlink = useMutation(api.bridgeSync.unlinkSameFolder);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setWorking(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
    }
  };
  if (folder.sameAs)
    return (
      <span className="device-folder-twin">
        The same folder as on {folder.sameAs.computer}, so its files come into Spectra once.
        {folder.sameAs.byHand && folder.mountId ? (
          <>
            {" "}
            <button type="button" className="device-folder-twin-action" disabled={working} onClick={() => void run(() => unlink({ mountId: folder.mountId as Id<"bridgeMounts"> }))}>
              Unlink
            </button>
          </>
        ) : null}
      </span>
    );
  if (!folder.alsoOn) return null;
  return (
    <span className="device-folder-twin">
      {folder.alsoOn} also syncs a folder called {folder.name}. If it&apos;s the same folder kept on both by OneDrive, Dropbox or iCloud, link them so its files come into Spectra once.
      {folder.mountId && folder.alsoOnMountId ? (
        <>
          {" "}
          <button
            type="button"
            className="device-folder-twin-action"
            disabled={working}
            onClick={() => void run(() => link({ mountId: folder.mountId as Id<"bridgeMounts">, twinMountId: folder.alsoOnMountId as Id<"bridgeMounts"> }))}
          >
            {working ? "Linking…" : `Same folder as on ${folder.alsoOn}`}
          </button>
        </>
      ) : null}
      {failed ? <span className="block text-[var(--text-danger,var(--text-secondary))]">Couldn&apos;t link the folders. Try again.</span> : null}
    </span>
  );
}

/*
 * What is still on its way, each way, said as two lanes with arrows: down to
 * the computer, up to Spectra, and what needs a person (changed on both
 * sides, or a write that failed). Nothing waiting: one quiet line saying so.
 */
function SyncLanes({ backlog, computer, single }: { backlog: FolderBacklog; computer: string; single: boolean }) {
  const down = backlog.toComputer.length;
  const up = backlog.toSpectra.length;
  const both = backlog.conflict.length;
  const failed = backlog.problem.length;
  const names = (list: FolderBacklog[keyof FolderBacklog]) =>
    list.slice(0, 6).map((file) => file.path.split("/").pop() || file.path).join(", ") + (list.length > 6 ? ", and more" : "");
  if (!down && !up && !both && !failed) return null;
  return (
    <span className="device-folder-lanes" aria-label="Still to sync">
      {down ? (
        <span className="device-folder-lane" data-way="down" title={`${names(backlog.toComputer)}. Saved here once ${computer} is on and the file isn't open in Office.`}>
          <Icon name="arrowDown" size={12} />
          <span className="min-w-0 truncate">{single ? "Spectra's edits" : `Spectra's edits to ${fileCount(down)}`} on the way to {computer}</span>
        </span>
      ) : null}
      {up ? (
        <span className="device-folder-lane" data-way="up" title={`${names(backlog.toSpectra)}. Spectra takes in the saved file within a minute, or when it's next opened there.`}>
          <Icon name="arrowUp" size={12} />
          <span className="min-w-0 truncate">{single ? "Edits made here" : `Edits to ${fileCount(up)}`} on the way to Spectra</span>
        </span>
      ) : null}
      {both ? (
        <span
          className="device-folder-lane"
          data-way="both"
          title={`${names(backlog.conflict)}. Edited here and in Spectra since they last matched. Nothing is lost: open ${single ? "it" : "each"} in Spectra to keep both sets of changes.`}
        >
          <Icon name="info" size={12} />
          <span className="min-w-0 truncate">
            {single ? "Edited in both places" : `${fileCount(both)} edited in both places`}, open in Spectra to combine
          </span>
        </span>
      ) : null}
      {failed ? (
        <span className="device-folder-lane" data-way="stuck" title={names(backlog.problem)}>
          <Icon name="problem" size={12} />
          <span className="min-w-0 truncate">{single ? "Couldn't sync" : `${fileCount(failed)} couldn't sync`}, retry the folder</span>
        </span>
      ) : null}
    </span>
  );
}

const ACTIVITY_GLYPH: Record<string, IconName> = {
  scan: "done",
  toSpectra: "arrowUp",
  fromSpectra: "arrowDown",
  conflict: "info",
  error: "problem",
};
const ACTIVITY_SHOWN = 6;

/*
 * What Bridge did lately on this computer, kept on the computer itself (the
 * tray's Show sync log opens the same record as a file). A quiet folder's
 * repeated checks are one line saying how often they happened.
 */
function SyncActivity({ entries, now }: { entries: BridgeSyncLogEntry[]; now: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, ACTIVITY_SHOWN);
  return (
    <section aria-label="Sync activity" className="device-activity">
      <h4 className="device-card-subhead">Sync activity</h4>
      <ol className="device-activity-list">
        {shown.map((entry, index) => (
          <li key={`${entry.at}:${index}`} className="device-activity-row" data-kind={entry.kind}>
            <Icon name={ACTIVITY_GLYPH[entry.kind] ?? "syncing"} size={13} />
            <span className="device-activity-folder">{entry.folder}</span>
            <span className="device-activity-detail">
              {entry.detail}
              {entry.repeats ? <span className="device-activity-repeats"> ({entry.repeats + 1} times)</span> : null}
            </span>
            <time className="device-activity-when" dateTime={new Date(entry.at).toISOString()} title={new Date(entry.at).toLocaleString()}>
              {timeAgo(entry.at, now)}
            </time>
          </li>
        ))}
      </ol>
      {entries.length > ACTIVITY_SHOWN ? (
        <button type="button" className="device-folder-browse" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? "Show less" : `Show all ${entries.length}`}
        </button>
      ) : null}
    </section>
  );
}
