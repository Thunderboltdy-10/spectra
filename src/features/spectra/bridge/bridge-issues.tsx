"use client";

import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { IssueEntry, IssueMark } from "@/components/ui/issue-mark";
import { restartForUpdate } from "./client";

/*
 * What is wrong with Spectra for desktop on this computer, for the mark on
 * Devices in the rail. The toast says it once when it happens; the mark keeps
 * it where it lives until it is fixed.
 */

export type BridgeIssue = {
  /** A few words. */
  title: string;
  /** One line more, or none. */
  detail?: string;
  /** Where the fix is. */
  fix: { label: string; href: string };
};

type Issues = { entry: BridgeIssue | null; update: string | null };

let issues: Issues = { entry: null, update: null };
const listeners = new Set<() => void>();

function publish(next: Partial<Issues>) {
  const merged = { ...issues, ...next };
  if (merged.entry === issues.entry && merged.update === issues.update) return;
  issues = merged;
  for (const listener of listeners) listener();
}

export function publishBridgeEntryIssue(entry: BridgeIssue | null) {
  if (entry && issues.entry && entry.title === issues.entry.title && entry.detail === issues.entry.detail) return;
  publish({ entry });
}

export function publishDesktopUpdate(version: string | null) {
  publish({ update: version });
}

export function useBridgeIssues() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => issues,
    () => issues,
  );
}

/** The mark on Devices: nothing when all is well. */
export function DevicesIssueMark({ className }: { className?: string }) {
  const { entry, update } = useBridgeIssues();
  const router = useRouter();
  if (!entry && !update) return null;
  return (
    <IssueMark
      tone={entry ? "warning" : "info"}
      size="xs"
      label={entry ? entry.title : `Spectra ${update} is ready`}
      className={className}
    >
      {entry ? (
        <IssueEntry
          title={entry.title}
          actions={
            <button type="button" onClick={() => router.push(entry.fix.href)}>
              {entry.fix.label}
            </button>
          }
        >
          {entry.detail}
        </IssueEntry>
      ) : null}
      {update ? (
        <IssueEntry
          tone="info"
          title={`Spectra ${update} is ready`}
          actions={
            <button type="button" onClick={() => void restartForUpdate()}>
              Restart now
            </button>
          }
        >
          Spectra for desktop closes and opens again in a few seconds.
        </IssueEntry>
      ) : null}
    </IssueMark>
  );
}
