"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { useClosedNotice } from "@/components/ui/closed-notices";
import { liveFolder, type FolderView } from "../devices/devices-model";
import { DEVICES_HREF } from "./client";
import { awayWords, useLibraryBridge } from "./folder-issues";

/** How long "Synced Biology, 12 files" stays after a run that was seen. */
const DONE_MS = 8_000;
/** A problem is said here for this long, once a visit; then it lives as a mark on its folder. */
const ALARM_MS = 6_000;
const alarmsSaid = new Map<string, number>();

/*
 * What this computer is doing for the Library, right where its files appear.
 * It comes from Bridge, so a refresh shows the same sync still going. A run
 * that was seen says it is done, then the strip goes: quiet when everything is
 * up to date. A problem shows here briefly when it happens, then waits as a
 * mark on the folder it is about (folder-issues.tsx).
 */
export function LibrarySyncStrip() {
  const { status, checked, reachability } = useLibraryBridge() ?? { status: null, checked: false, reachability: "offline" as const };
  const about = !status ? "none" : !status.paired || reachability !== "connected" ? "away" : "folders";
  const { closed, close } = useClosedNotice(`library-sync:${about}`, "visit");
  const mounts = status?.mounts ?? [];
  const folders = mounts.map((mount) => liveFolder(mount, Boolean(status?.paused)));
  const finished = useFinished(folders, about === "folders");
  const away = about === "away" ? awayWords(reachability, Boolean(status?.paired)) : null;
  // Offline, the app says so once for everything; nothing more here.
  const say = checked && status && folders.length && (about !== "away" || away) ? stripLine(folders, away?.reason ?? null, finished) : null;
  const saying = useBriefly(say?.alarm ? say.line : null);
  if (!say || closed || (say.alarm && !saying)) return null;
  const { line, href, done, progress, alarm } = say;
  return (
    <div className="library-sync-strip" data-tone={alarm ? "warning" : undefined}>
      <Link href={href}>
        <Icon name={done ? "done" : alarm ? "problem" : "syncing"} size={13} />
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

type StripLine = { line: string; href: string; done: boolean; alarm: boolean; progress: { synced: number; total: number } | null };

function stripLine(folders: FolderView[], away: string | null, finished: string | null): StripLine | null {
  // Where the strip leads in the Devices hub: the folder that needs you, or the live queue.
  const activity = `${DEVICES_HREF}?tab=activity`;
  if (away) {
    const names = folders.length > 1 ? `${folders[0].name} and ${folders.length - 1} more aren't` : `${folders[0].name} isn't`;
    return { line: `${names} syncing: ${away}.`, href: DEVICES_HREF, done: false, alarm: true, progress: null };
  }
  const problem = folders.find((folder) => folder.tone === "attention");
  if (problem)
    return {
      line: `${problem.name}: ${problem.detail ?? problem.label}`,
      href: `${DEVICES_HREF}?tab=files&folder=${encodeURIComponent(problem.id)}`,
      done: false,
      alarm: true,
      progress: null,
    };
  const busy = folders.filter((folder) => folder.tone === "busy");
  if (busy.length) {
    const synced = busy.reduce((sum, folder) => sum + (folder.progress?.synced ?? 0), 0);
    const total = busy.reduce((sum, folder) => sum + (folder.progress?.total ?? 0), 0);
    const progress = total > 0 ? { synced, total } : null;
    const names = busy.length === 1 ? busy[0].name : `${busy.length} folders`;
    const line = progress && progress.synced < progress.total ? `Syncing ${names}, ${synced.toLocaleString()} of ${total.toLocaleString()} files` : `Syncing ${names}`;
    return { line, href: activity, done: false, alarm: false, progress };
  }
  if (finished) return { line: finished, href: activity, done: true, alarm: false, progress: null };
  return null;
}

/** True for a little while after a problem is first seen in this visit; after that its folder's mark has it. */
function useBriefly(signature: string | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!signature) return;
    const first = alarmsSaid.get(signature) ?? Date.now();
    alarmsSaid.set(signature, first);
    const left = first + ALARM_MS - Date.now();
    if (left <= 0) return;
    tick((n) => n + 1);
    const timer = window.setTimeout(() => tick((n) => n + 1), left);
    return () => window.clearTimeout(timer);
  }, [signature]);
  const first = signature ? alarmsSaid.get(signature) : undefined;
  return first !== undefined && Date.now() - first < ALARM_MS;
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
