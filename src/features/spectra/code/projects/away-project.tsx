"use client";

import { useConvex } from "convex/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { useBridgeAvailability } from "../../bridge/availability";
import { formatRelativeTime } from "../../components/spectra-view-model";
import { useSpectraRouter } from "../../hooks/use-spectra-router";
import { codeHref } from "./available";
import { bringBack, type LatestBackup } from "./backup";

/** A project whose folder is on another computer. Its backup, when it has one, can become a folder here. */
export function AwayProject({ artifactId, name, computer }: { artifactId: string; name: string; computer: string }) {
  const convex = useConvex();
  const router = useSpectraRouter();
  const ready = useBridgeAvailability() === "ready";
  const [backup, setBackup] = useState<LatestBackup | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    // Someone it was shared with has no backup to read.
    convex.query(api.codeBackups.latest, { artifactId: artifactId as Id<"spectraArtifacts"> }).then((found) => live && setBackup(found), () => undefined);
    return () => void (live = false);
  }, [convex, artifactId]);
  const bring = async () => {
    setBusy(true);
    try {
      const project = await bringBack(name, backup!);
      if (project) router.push(codeHref("", project.id));
    } catch (error) {
      toast.error("It couldn’t be brought here", { description: error instanceof Error ? error.message : undefined });
    }
    setBusy(false);
  };
  const where = computer || "another computer";
  return (
    <div className="m-auto"><EmptyState
      icon="computer"
      title={`This project is on ${where}`}
      detail={!backup ? "Its files stay there. Open Spectra on that computer to see them."
        : `Its backup from ${formatRelativeTime(backup.at)} has ${backup.files} ${backup.files === 1 ? "file" : "files"}. ${ready ? "Bring it here as a new folder. Files with passwords aren’t in it." : "With Spectra for desktop open on this computer, you can bring it here."}`}
      action={backup && ready ? <Button variant="primary" disabled={busy} onClick={() => void bring()}>{busy ? "Bringing it here" : "Bring it here"}</Button> : undefined}
    /></div>
  );
}
