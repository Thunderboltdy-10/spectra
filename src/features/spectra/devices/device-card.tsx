"use client";

import { objectAttrs } from "@/components/ui/spectra-targets";
import { useClosedNotice } from "@/components/ui/closed-notices";
import Link from "next/link";
import { useMutation } from "convex/react";
import { useRef, useState, type CSSProperties } from "react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AddMenu } from "./add-menu";
import { FolderArt, FolderInside, FolderMenu, folderState, placeWords, WaitingPills } from "./folder-ui";
import { useLifeArrival, useLifeDeparture, useLifeJoin } from "../life/use-life";
import type { LocalDeviceRequest } from "./actions";
import { timeAgo, type DeviceTone, type DeviceView, type FolderView } from "./devices-model";
import { EMPTY_BACKLOG, type FolderBacklog, type SyncBacklog } from "./sync-backlog";
import { bridgeVersionOlder } from "../bridge/client";
import { FOLDER_INKS, type HubPlace } from "./hub-model";
import { SyncStateMark } from "../sync/sync-state-mark";
import { SYNC_STATES, cueFromDeviceWord, type SyncState } from "../sync/states";
import { syncNowFailure } from "../sync/manual-sync";
import { toast } from "@/components/ui/toast";

/** A device's or folder's tone in the six states (sync/states.ts); Synced draws nothing. */
export const TONE_STATE: Record<DeviceTone, SyncState> = {
  ok: "synced",
  busy: "syncing",
  paused: "paused",
  attention: "needs-you",
  offline: "waiting",
};

const DEVICE_FIGURE = { bars: "[data-device-name], [data-device-meta]" };

/*
 * One computer on the hub's Overview: its name and whether it is connected,
 * what it keeps in sync, and at its foot its health and its update. Pressing a
 * folder opens it here, in the place of the rest; everything else that can be
 * done with it is behind its three dots; the computer's own log and Remove
 * are behind the card's. Folder actions run on this computer only.
 */
export function DeviceCard({
  device,
  now,
  busy,
  fresh,
  lifeKey,
  onAction,
  onReconnect,
  choose,
  downloadUrl,
  backlog,
  latestVersion,
  updateMessage,
  onCloseUpdate,
  places,
  leftOut,
  onRemove,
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
  /** Safari can't ask Bridge which computer it is on: the person says. */
  choose?: () => void;
  /** Where to get Bridge, offered while this computer's Bridge is not running. */
  downloadUrl?: string | null;
  /** What each folder still has to move, both ways. */
  backlog?: SyncBacklog;
  /** The newest published Bridge, to say when this one is older. */
  latestVersion?: string | null;
  /** What pressing Check for update said, shown beside the button. */
  updateMessage?: string;
  onCloseUpdate?: () => void;
  /** Where each folder or file stands in the Library, by its grant. */
  places?: ReadonlyMap<string, HubPlace>;
  /** The files each folder keeps on the computer, by its grant. */
  leftOut?: ReadonlyMap<string, Array<{ path: string; reason: string }>>;
  /** Asks to remove this computer from Spectra (it confirms first). */
  onRemove?: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [opened, setOpened] = useState<string | null>(null);
  useLifeArrival(ref, lifeKey, fresh ? "human" : undefined, DEVICE_FIGURE);
  useLifeJoin(ref, lifeKey);
  useLifeDeparture(ref, true, DEVICE_FIGURE, lifeKey);
  const local = device.isThisComputer && device.live;
  const computer = device.isThisComputer ? "this computer" : device.name;
  const inside = opened ? device.folders.find((folder) => folder.id === opened) : undefined;
  // A development edition (0.1.3+dev) updates from its own build, never from the public release.
  const devEdition = /[+-]dev/i.test(device.version ?? "");
  const older = !device.updateRequired && !devEdition && bridgeVersionOlder(device.version, latestVersion);
  const facts = [
    device.platformLabel,
    device.version ? `Spectra for desktop ${device.version}` : null,
    device.lastSyncAt ? `synced ${timeAgo(device.lastSyncAt, now)}` : null,
  ].filter(Boolean);
  const updateNote = updateMessage ?? device.updateNote;
  const updateWords = updateNote ?? (older ? `out:${latestVersion}` : "");
  // Closed, a standing note stays closed until it says something else.
  const standing = useClosedNotice(`device-update:${lifeKey}:${updateWords}`, "device");
  const closeUpdate = () => (updateMessage ? onCloseUpdate?.() : standing.close());
  const manualUpdate = /too old|could not be installed/i.test(updateNote ?? "");
  // The state's word says it when all is well; a sentence shows only when it asks for something.
  const says = device.tone === "attention" || device.tone === "paused" || device.tone === "offline" ? (device.problem ?? device.detail) : null;

  return (
    <article
      ref={ref}
      data-device-row={device.isThisComputer ? "this" : "other"}
      data-device-key={device.isThisComputer ? "this" : (device.id ?? device.name)}
      data-tone={device.tone}
      {...(device.id ? objectAttrs("device", device.id) : {})}
      aria-labelledby={`device-${lifeKey}`}
      className="device-card"
    >
      <header className="device-card-head">
        <span aria-hidden className="device-card-light" />
        <h3 id={`device-${lifeKey}`} data-device-name className="device-card-name">
          {device.name}
        </h3>
        {device.isThisComputer ? <span className="device-card-here">This computer</span> : null}
        <span data-device-meta className="device-card-state" title={says ? undefined : device.detail}>
          <SyncStateMark cue={cueFromDeviceWord(device.label, device.problem ?? device.detail)} />
          {SYNC_STATES[cueFromDeviceWord(device.label).state].word}
        </span>
        {local || (onRemove && device.id) ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton icon="more" label={`More for ${device.isThisComputer ? "this computer" : device.name}`} size="compact" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {local ? (
                <DropdownMenuItem disabled={busy === "show_logs"} onSelect={() => onAction({ action: "show_logs" })}>
                  <Icon name="log" size={15} />
                  Show logs
                </DropdownMenuItem>
              ) : null}
              {onRemove && device.id ? (
                <DropdownMenuItem className="text-[var(--danger)]" onSelect={onRemove}>
                  <Icon name="trash" size={15} />
                  {device.isThisComputer ? "Remove this device" : `Remove ${device.name}`}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </header>
      {says ? <p className="device-card-meta" data-tone={device.tone}>{says}</p> : null}
      {device.uploadsHeld ? <SendRestToday /> : null}

      {inside ? (
        <section ref={focusOnce} tabIndex={-1} aria-label={inside.name} className="device-opened" style={ink(device, inside)} data-tone={inside.tone} data-paused={inside.paused || undefined}>
          <header className="device-opened-head">
            <IconButton
              icon="arrowLeft"
              label={`Back to everything on ${computer}`}
              size="compact"
              onClick={() => setOpened(null)}
            />
            <FolderArt folder={inside} size={32} />
            <div className="min-w-0 flex-1">
              <h4 className="device-folder-name">{inside.name}</h4>
              <FolderState folder={inside} backlog={backlog?.byFolder.get(inside.id) ?? EMPTY_BACKLOG} computer={computer} />
            </div>
            <FolderMenu folder={inside} place={places?.get(inside.id)} act={local && inside.actionable} busy={busy} onAction={onAction} />
          </header>
          <FolderInside key={inside.id} folder={inside} computer={computer} backlog={backlog} left={leftOut?.get(inside.id)} />
        </section>
      ) : (
        <section aria-label={`Files and folders on ${device.name}`}>
          {!device.folders.length && local ? (
            <p className="device-card-quiet">
              Nothing syncs from this computer yet. Add a folder or files: anything synced here before comes back as it was.
            </p>
          ) : null}
          <ul className="device-folders">
            {device.folders.map((folder) => (
              <FolderTile
                key={folder.id}
                folder={folder}
                style={ink(device, folder)}
                local={local}
                busy={busy}
                onAction={onAction}
                onOpen={() => setOpened(folder.id)}
                backlog={backlog?.byFolder.get(folder.id) ?? EMPTY_BACKLOG}
                computer={computer}
                place={places?.get(folder.id)}
              />
            ))}
            {local ? (
              <li>
                <AddMenu>
                  <button type="button" className="device-folder-add" aria-label="Add something to sync">
                    <span aria-hidden className="device-folder-add-mark">
                      <Icon name="add" size={18} />
                    </span>
                    <span>
                      <span className="block font-medium text-[var(--text-primary)]">Add</span>
                      <span className="block text-caption">{device.onenote?.available ? "A folder, files or a notebook" : "A folder or files"}</span>
                    </span>
                  </button>
                </AddMenu>
              </li>
            ) : null}
          </ul>
          {!device.folders.length && !local ? <p className="device-card-quiet">No files or folders yet.</p> : null}
          {!local ? (
            <p className="device-card-quiet">
              {device.sealed ? "Change what syncs in Spectra's app on this Mac." : device.isThisComputer ? "Connect this computer to change what syncs." : "Change what syncs in Spectra on that computer."}
            </p>
          ) : null}
        </section>
      )}

      {(older || updateNote) && (updateMessage || !standing.closed) ? (
        <p className="device-card-update" role="status" data-problem={manualUpdate || undefined}>
          <Icon name={manualUpdate ? "problem" : "info"} size={14} />
          <span>
            {updateNote ??
              (device.isThisComputer
                ? `Spectra for desktop ${latestVersion} is out. Spectra asks on this computer before it installs, or choose Update.`
                : `Spectra for desktop ${latestVersion} is out. Spectra on ${device.name} asks there before it installs.`)}
          </span>
          <button type="button" className="device-card-update-close" aria-label="Close this note" onClick={closeUpdate}>
            <Icon name="close" size={13} />
          </button>
        </p>
      ) : null}

      <footer className="device-card-foot">
        <span className="min-w-0 flex-[1_1_160px] truncate">
          {facts.join(", ")}
          {device.updateRequired ? ". Its Spectra for desktop is out of date." : "."}
        </span>
        {device.isThisComputer && !device.sealed && (local || device.updateRequired) ? (
          <Button variant={device.updateRequired ? "primary" : "ghost"} size="sm" disabled={busy === "update"} onClick={() => onAction({ action: "update" })}>
            {busy === "update" ? "Checking…" : device.updateRequired || older ? "Update" : "Check for update"}
          </Button>
        ) : null}
        {choose ? (
          <Button variant="ghost" size="sm" onClick={choose}>
            {device.isThisComputer ? "Not this Mac" : "This is this Mac"}
          </Button>
        ) : null}
        {device.isThisComputer && !device.sealed && !local && !device.updateRequired && onReconnect ? (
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
        {device.isThisComputer && !device.sealed && !local && !device.updateRequired && !manualUpdate && downloadUrl ? (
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

/** What a press opens takes the focus the pressed tile had. */
const focusOnce = (node: HTMLElement | null) => node?.focus({ preventScroll: true });

/** The ink a folder wears, in the order its computer lists it. */
function ink(device: DeviceView, folder: FolderView) {
  const index = device.folders.findIndex((entry) => entry.id === folder.id);
  return { "--folder-ink": `var(${FOLDER_INKS[Math.max(0, index) % FOLDER_INKS.length]!})` } as CSSProperties;
}

/** Done on the computer but not yet in Spectra: it is still on its way, not up to date. */
export function arriving(folder: FolderView, place: HubPlace | undefined): FolderView {
  if (place || folder.paused || folder.tone !== "ok" || !folder.actionable) return folder;
  return { ...folder, tone: "busy", label: "On its way", detail: undefined, progress: undefined };
}

function FolderState({ folder, backlog, computer }: { folder: FolderView; backlog: FolderBacklog; computer: string }) {
  return (
    <span className="device-folder-state">
      {SYNC_STATES[TONE_STATE[folder.tone]].glyph ? (
        <Icon name={SYNC_STATES[TONE_STATE[folder.tone]].glyph!} size={13} accent={SYNC_STATES[TONE_STATE[folder.tone]].accent} animate={folder.tone === "busy"} />
      ) : null}
      <span className="min-w-0 truncate">{folderState(folder)}</span>
      <WaitingPills backlog={backlog} computer={computer} single={folder.kind === "file"} />
    </span>
  );
}

function FolderTile({
  folder,
  style,
  local,
  busy,
  onAction,
  onOpen,
  backlog,
  computer,
  place,
}: {
  folder: FolderView;
  style: CSSProperties;
  local: boolean;
  busy: string | null;
  onAction: (request: LocalDeviceRequest) => void;
  onOpen: () => void;
  backlog: FolderBacklog;
  /** "this computer", or the other computer's name. */
  computer: string;
  place?: HubPlace;
}) {
  const body = (
    <>
      <FolderArt folder={folder} />
      <span className="min-w-0 flex-1">
        <span className="device-folder-name">{folder.name}</span>
        <FolderState folder={arriving(folder, place)} backlog={backlog} computer={computer} />
        <span className="device-folder-where" data-unsorted={place && !place.workspace ? true : undefined}>
          {placeWords(place)}
        </span>
      </span>
    </>
  );
  return (
    <li {...objectAttrs("synced", folder.id)} className="device-folder" data-tone={folder.tone} data-paused={folder.paused || undefined} style={style}>
      {folder.kind !== "file" ? (
        <button type="button" className="device-folder-main" title={folder.path} onClick={onOpen}>
          {body}
        </button>
      ) : place ? (
        <Link href={`/library?nodeId=${place.nodeId}`} className="device-folder-main" title={folder.path}>
          {body}
        </Link>
      ) : (
        <span className="device-folder-main" title={folder.path}>
          {body}
        </span>
      )}
      <FolderMenu folder={folder} place={place} act={local && folder.actionable} busy={busy} onAction={onAction} />
    </li>
  );
}

/** Past the day's 2 GB: the person can send the rest today anyway (bridge.syncNow lifts it). */
function SendRestToday() {
  const syncNow = useMutation(api.bridge.syncNow);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  return (
    <Button
      variant="ghost"
      size="sm"
      className="device-card-lift"
      data-state={state}
      disabled={state !== "idle"}
      onClick={() => {
        setState("sending");
        void syncNow({}).then(
          () => setState("sent"),
          (error) => {
            setState("idle");
            toast.error(syncNowFailure(error, "Sending didn't start. Try again."));
          },
        );
      }}
    >
      <Icon name={state === "sent" ? "check" : "arrowUp"} className="h-3.5 w-3.5" />
      {state === "sent" ? "Sending the rest" : "Send the rest today"}
    </Button>
  );
}
