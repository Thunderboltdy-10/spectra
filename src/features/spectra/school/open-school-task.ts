"use client";

import { useCallback, type MouseEvent } from "react";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { spectraBus } from "../events";

/*
 * Where a ManageBac task opens (docs/workspace/04, "Tasks are items"): as its
 * card, beside whatever page it was pressed on, so a deadline on Home, in the
 * Library or in School opens without leaving. A task is an item, not an
 * artifact: the card shows what the school says and keeps what is the
 * student's own (done, notes, the plan they made). The link under it stays
 * School's, so a new tab or a copied link still goes somewhere true.
 */

export const schoolTaskHref = (recordId: string) => `/school?task=${encodeURIComponent(recordId)}`;

/** Opens a task's card; false where no page can show one, so its link is followed. */
export const openSchoolTask = (recordId: string) => spectraBus.command("task.open", { recordId }) > 0;

export function useOpenSchoolTask() {
  const router = useRouter();
  const open = useCallback(
    (recordId: string) => {
      if (!openSchoolTask(recordId)) router.push(schoolTaskHref(recordId));
    },
    [router],
  );
  /** For a link's onClick: a plain press opens the card; a press meant for a new tab keeps the link. */
  const onTaskClick = useCallback(
    (recordId: string) => (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(recordId);
    },
    [open],
  );
  return { open, onTaskClick };
}
