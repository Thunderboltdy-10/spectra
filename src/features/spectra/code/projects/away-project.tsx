"use client";

import { useConvex, useMutation } from "convex/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { useBridgeAvailability } from "../../bridge/availability";
import { DEVICES_HREF } from "../../bridge/client";
import { formatRelativeTime } from "../../components/spectra-view-model";
import { goWithinCode } from "./go-within";
import { projectHref } from "./available";
import { computer as reach } from "./afar/computers";
import { awayWords } from "./afar/line";
import { bringBack, type LatestBackup } from "./backup";
import { placeHere } from "./in-library";
import { askCode } from "./protocol";
import type { CodeCard } from "./use-code";

/** Its backup, when it has one, can become a folder here. */
function useBackup(artifactId: string, name: string) {
  const convex = useConvex();
  const set = useMutation(api.codeProjects.set);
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
      if (!project) return setBusy(false);
      // The same project, now with its folder here: its item and its chat stay the ones it had.
      await askCode("set-project", { projectId: project.id, library: artifactId });
      await set({ artifactId: artifactId as Id<"spectraArtifacts">, place: placeHere(project.id) });
      goWithinCode(projectHref(artifactId));
    } catch (error) {
      toast.error("It couldn’t be brought here", { description: error instanceof Error ? error.message : undefined });
    }
    setBusy(false);
  };
  const act = backup && ready ? <Button variant="primary" size="sm" disabled={busy} onClick={() => void bring()}>{busy ? "Bringing it here" : "Bring it here"}</Button> : undefined;
  return { backup, ready, act };
}

type Why = CodeCard["why"];

/** Why its files and its app can't be reached now, and what brings them back. */
export function whyAway(why: Why, computer: string) {
  if (why === "gone") return `${computer} isn’t connected to your account any more. Connect it again there to work with this project’s files.`;
  if (why === "joining") return `Connecting to ${computer}.`;
  return why ? `${awayWords(why, computer)}${why === "old" ? "" : " Files, terminal and app come back with it."}` : null;
}

const tryAgain = (why: Why, id: string | null | undefined) => (id && (why === "off" || why === "asleep" || why === "lost") ? <Button size="sm" variant="ghost" onClick={() => reach(id).retry()}>Try again</Button> : null);

/** Over a chat that goes on without them: why its files and its app aren't here. */
export function AwayLine({ artifactId, name, computer, near, why, id }: { artifactId: string; name: string; computer: string; near: boolean; why?: Why; /** That computer, for trying it again. */ id?: string | null }) {
  const { act } = useBackup(artifactId, name);
  return (
    <p className="code-computer-note code-away-line" role="status">
      <Icon name="computer" size={16} />
      <span>{near ? "Spectra for desktop isn’t open here, so this project’s files and app wait until it is." : whyAway(why, computer) ?? `Its files and its app are on ${computer}.`}</span>
      {near ? <Button asChild size="sm" variant="ghost"><Link href={DEVICES_HREF}>Go to Computers</Link></Button> : (act ?? tryAgain(why, id))}
    </p>
  );
}

/** A project whose folder is on another computer. */
export function AwayProject({ artifactId, name, computer, why, id }: { artifactId: string; name: string; computer: string; why?: Why; id?: string | null }) {
  const { backup, ready, act } = useBackup(artifactId, name);
  const where = computer || "another computer";
  return (
    <div className="m-auto"><EmptyState
      icon="computer"
      title={`This project is on ${where}`}
      detail={!backup || !ready && why ? whyAway(why, where) ?? "Its files stay there. Open Spectra on that computer to see them."
        : `Its backup from ${formatRelativeTime(backup.at)} has ${backup.files} ${backup.files === 1 ? "file" : "files"}. ${ready ? "Bring it here as a new folder. Files with passwords aren’t in it." : "With Spectra for desktop open on this computer, you can bring it here."}`}
      action={act ?? tryAgain(why, id)}
    /></div>
  );
}
