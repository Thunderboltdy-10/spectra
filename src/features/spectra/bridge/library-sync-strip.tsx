"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { useClosedNotice } from "@/components/ui/closed-notices";
import { liveFolder, type FolderView } from "../devices/devices-model";
import { DEVICES_HREF } from "./client";
import { useBridgeHealth } from "./use-bridge";

/** How long "Synced Biology, 12 files" stays after a run that was seen. */
const DONE_MS = 8_000;

/*
 * What this computer is doing for the Library, right where its files appear.
 * It comes from Bridge, so a refresh shows the same sync still going. A run
 * that was seen says it is done, then the strip goes: quiet when everything is
 * up to date.
 */
export function LibrarySyncStrip() {
  const { status, checked, reachability } = useBridgeHealth();
  const about = !status ? "none" : !status.paired || reachability !== "connected" ? "away" : "folders";
  const { closed, close } = useClosedNotice(`library-sync:${about}`, "visit");
  const mounts = status?.mounts ?? [];
  const folders = mounts.map((mount) => liveFolder(mount, Boolean(status?.paused)));
  const finished = useFinished(folders, about === "folders");
  if (!checked || !status) return null;
  if (folders.length === 0) return null;

  let line: string | null = null;
  // Where the strip leads in the Devices hub: the folder that needs you, or the live queue.
  let href = `${DEVICES_HREF}?tab=activity`;
  let done = false;
  let progress: { synced: number; total: number } | null = null;
  if (!status.paired || reachability !== "connected") {
    line = `${folders[0].name}${folders.length > 1 ? ` and ${folders.length - 1} more` : ""} can't sync until Bridge is connected.`;
    href = DEVICES_HREF;
  } else {
    const problem = folders.find((folder) => folder.tone === "attention");
    const busy = folders.filter((folder) => folder.tone === "busy");
    if (problem) {
      line = `${problem.name}: ${problem.detail ?? problem.label}`;
      href = `${DEVICES_HREF}?tab=files&folder=${encodeURIComponent(problem.id)}`;
    }
    else if (busy.length) {
      const synced = busy.reduce((sum, folder) => sum + (folder.progress?.synced ?? 0), 0);
      const total = busy.reduce((sum, folder) => sum + (folder.progress?.total ?? 0), 0);
      progress = total > 0 ? { synced, total } : null;
      const names = busy.length === 1 ? busy[0].name : `${busy.length} folders`;
      line = progress && progress.synced < progress.total ? `Syncing ${names}, ${synced.toLocaleString()} of ${total.toLocaleString()} files` : `Syncing ${names}`;
    } else if (finished) {
      line = finished;
      done = true;
    }
  }
  if (!line || closed) return null;
  return (
    <div className="library-sync-strip">
      <Link href={href}>
        <Icon name={done ? "done" : "syncing"} size={13} />
        <span className="min-w-0 truncate">{line}</span>
        {progress ? (
          <span aria-hidden className="library-sync-progress">
            <span style={{ width: `${(progress.synced / progress.total) * 100}%` }} />
          </span>
        ) : null}
      </Link>
      <button type="button" aria-label="Close this note" onClick={close}>
        <Icon name="close" size={13} />
      </button>
    </div>
  );
}

/** Says what just finished, once, for the runs this page saw going. */
function useFinished(folders: FolderView[], following: boolean): string | null {
  const running = useRef(new Set<string>());
  const [line, setLine] = useState<string | null>(null);
  const signature = following ? folders.map((folder) => `${folder.id}:${folder.tone}:${folder.label}`).join("|") : "";
  useEffect(() => {
    if (!signature) return;
    const ended = folders.filter((folder) => running.current.has(folder.id) && folder.tone === "ok" && folder.label !== "Checking for changes");
    for (const folder of folders) {
      if (folder.tone === "busy") running.current.add(folder.id);
      else if (ended.includes(folder) || folder.tone !== "ok") running.current.delete(folder.id);
    }
    if (ended.length) setLine(ended.length === 1 ? doneWords(ended[0]!) : `Synced ${ended.length} folders`);
    // Only what changed says anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  useEffect(() => {
    if (!line) return;
    const timer = window.setTimeout(() => setLine(null), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [line]);
  return line;
}

function doneWords(folder: FolderView) {
  const count = /^Synced (.+)$/.exec(folder.label)?.[1];
  return count ? `Synced ${folder.name}, ${count}` : `Synced ${folder.name}`;
}
