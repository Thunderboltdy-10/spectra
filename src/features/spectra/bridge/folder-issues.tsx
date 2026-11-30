"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { IssueEntry, IssueMark, type IssueTone } from "@/components/ui/issue-mark";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { liveFolder } from "../devices/devices-model";
import { DEVICES_HREF, retryBridgeFolder, type BridgeReachability } from "./client";
import { useBridgeHealth } from "./use-bridge";

/*
 * A folder that this computer keeps in step carries its own problem: a small
 * mark on the folder wherever the Library shows it, opening to a line of what
 * is wrong and the way to fix it. The strip above the Library only says it
 * when it first happens.
 */

export type FolderIssue = {
  tone: IssueTone;
  title: string;
  detail?: string;
  /** The folder's grant, for Retry. */
  grantId: string;
  retry?: boolean;
  /** Where the fix is. */
  href: string;
  hrefLabel: string;
};

type Value = { health: ReturnType<typeof useBridgeHealth>; issues: Map<string, FolderIssue> };

const FolderIssues = createContext<Value | null>(null);

/**
 * Why this computer's folders aren't moving, when Bridge is away: a few words
 * and the line under them. Null while this browser is offline, which the app
 * already says once for everything.
 */
export function awayWords(reachability: BridgeReachability, paired: boolean): { title: string; reason: string; detail: string } | null {
  if (reachability === "offline") return null;
  if (reachability === "update-required")
    return { title: "Needs an update", reason: "Spectra for desktop needs an update", detail: "Update Spectra for desktop and changes here catch up." };
  if (reachability === "port-taken")
    return { title: "Not syncing right now", reason: "another app is using Spectra for desktop's port", detail: "Another app is using the port Spectra for desktop needs. Devices shows what to do." };
  if (reachability === "running" || (reachability === "connected" && !paired))
    return { title: "Not syncing right now", reason: "Spectra for desktop isn't connected to this browser", detail: "Spectra for desktop is open but not connected to this browser. Connect it in Devices." };
  return { title: "Not syncing right now", reason: "Spectra for desktop isn't running", detail: "Spectra for desktop isn't running, so changes on this computer wait until it is." };
}

export function FolderIssuesProvider({ children }: { children: ReactNode }) {
  const health = useBridgeHealth();
  const cloud = useQuery(api.bridge.activeMounts, useAuthedArgs({}));
  const { status, reachability } = health;
  const issues = useMemo(() => {
    const found = new Map<string, FolderIssue>();
    if (!status || !cloud) return found;
    const nodeOf = new Map(cloud.map((mount) => [mount.grantId, mount.rootOrgNodeId as string | undefined]));
    const away = !status.paired || reachability !== "connected";
    if (away) {
      // Bridge is away: what was last known about this computer's folders.
      const words = awayWords(reachability, Boolean(status.paired));
      if (!words) return found;
      for (const mount of cloud) {
        if (status.deviceId && mount.deviceId !== status.deviceId) continue;
        if (!mount.rootOrgNodeId || mount.selectedFile) continue;
        found.set(mount.rootOrgNodeId, {
          tone: "warning",
          title: words.title,
          detail: words.detail,
          grantId: mount.grantId,
          href: DEVICES_HREF,
          hrefLabel: "Open Computers",
        });
      }
      return found;
    }
    for (const mount of status.mounts ?? []) {
      const nodeId = nodeOf.get(mount.id);
      if (!nodeId || mount.selectionKind === "file") continue;
      const folder = liveFolder(mount, Boolean(status.paused));
      const href = `${DEVICES_HREF}?tab=files&folder=${encodeURIComponent(folder.id)}`;
      if (folder.tone === "attention")
        found.set(nodeId, { tone: "warning", title: folder.label, detail: folder.detail, grantId: mount.id, retry: true, href, hrefLabel: "See why" });
      else if (folder.tone === "offline")
        found.set(nodeId, {
          tone: "info",
          title: folder.label,
          detail: folder.label === "OneNote is closed" ? "Open OneNote on this computer and new pages come in." : folder.detail,
          grantId: mount.id,
          href,
          hrefLabel: "Details",
        });
      else if (folder.tone === "paused" && !status.paused)
        found.set(nodeId, { tone: "info", title: "Paused", detail: "Changes here wait until you resume it.", grantId: mount.id, href, hrefLabel: "Resume in Devices" });
    }
    return found;
  }, [cloud, reachability, status]);
  const value = useMemo(() => ({ health, issues }), [health, issues]);
  return <FolderIssues.Provider value={value}>{children}</FolderIssues.Provider>;
}

/** Bridge health for the Library, read once for the page rather than by every row. */
export function useLibraryBridge() {
  return useContext(FolderIssues)?.health ?? null;
}

export function useFolderIssue(nodeId: string | undefined) {
  const issues = useContext(FolderIssues)?.issues;
  return nodeId ? issues?.get(nodeId) : undefined;
}

/** The mark on a folder: nothing when it is fine. */
export function FolderIssueMark({ nodeId, size = "xs", className }: { nodeId: string; size?: "xs" | "sm"; className?: string }) {
  const issue = useFolderIssue(nodeId);
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  if (!issue) return null;
  return (
    <IssueMark tone={issue.tone} size={size} label={issue.title} className={className}>
      <IssueEntry
        tone={issue.tone}
        title={issue.title}
        actions={
          <>
            {issue.retry ? (
              <button
                type="button"
                disabled={retrying}
                onClick={() => {
                  setRetrying(true);
                  void retryBridgeFolder(issue.grantId).catch(() => undefined).finally(() => setRetrying(false));
                }}
              >
                {retrying ? "Trying again…" : "Try again"}
              </button>
            ) : null}
            <button type="button" onClick={() => router.push(issue.href)}>
              {issue.hrefLabel}
            </button>
          </>
        }
      >
        {issue.detail}
      </IssueEntry>
    </IssueMark>
  );
}
