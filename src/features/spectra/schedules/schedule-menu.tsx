"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { changeSchedule, openSchedule } from "./open-schedule";
import { useScheduleActions, type ScheduleLine } from "./use-schedules";

/** What can be done with a schedule, the same on Home and over its result. */
export function ScheduleMenu({ row, className, results = false, onGone }: { row: ScheduleLine; className?: string; /** Offers the results a quiet last run leaves behind it. */ results?: boolean; onGone?: () => void }) {
  const act = useScheduleActions();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`More for ${row.name}`} className={className}>
            <Icon name="more" size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {results && row.hasResults ? <DropdownMenuItem onSelect={() => openSchedule(row.id)}>Open the results</DropdownMenuItem> : null}
          <DropdownMenuItem onSelect={() => changeSchedule(row)}>Change</DropdownMenuItem>
          <DropdownMenuItem disabled={row.running} onSelect={() => void act.runNow(row)}>Run now</DropdownMenuItem>
          {row.state === "done" ? null : (
            <DropdownMenuItem onSelect={() => void act.setPaused(row, row.state !== "paused")}>{row.state === "paused" ? "Resume" : "Pause"}</DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setAsking(true)}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={asking}
        title={`Delete ${row.name}?`}
        detail="It won't run again, and its results go with it. What it made in your Library stays."
        confirmLabel="Delete"
        destructive
        pending={deleting}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setDeleting(true);
          void act.remove(row).then((gone) => {
            setDeleting(false);
            setAsking(false);
            if (gone) onGone?.();
          });
        }}
      />
    </>
  );
}
