"use client";

import { EditorSkeleton } from "../components/editor-skeleton";
import { whereKept } from "../components/kept-on-words";
import { StudioExit } from "../components/studio-exit";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useConvexAuth } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { accountStorageRevision } from "@/lib/account-storage-scope";
import { bridgeUnavailableReason, useBridgeAvailability } from "./availability";
import { relayStoreCall } from "./device-relay";
import { useDeviceState } from "./device-works";

type Placed = {
  storageHome?: "device";
  storageStoreId?: string;
  /** Whose it is, as an artifact says it, and as a Library row does. */
  ownership?: "owned" | "shared";
  owned?: boolean;
};

/** Someone else's artifact, on their computer: nothing here can reach it, and none of this person's computers matter. */
const isTheirs = (artifact: Placed) => artifact.ownership === "shared" || artifact.owned === false;
const THEIRS = "It opens here once they move it online.";

/** Why a work kept on a computer can't open here, or nothing when it can. */
export function useDeviceWorkAway(artifact: Placed, checkRelay = false) {
  const availability = useBridgeAvailability();
  const { storeId, storeAsked } = useDeviceState();
  const theirs = isTheirs(artifact);
  const target = artifact.storageHome === "device" && !theirs ? artifact.storageStoreId : undefined;
  const checkingLocal = availability === "checking" || (availability === "ready" && !storeId && (!checkRelay || !storeAsked));
  const local = availability === "ready" && Boolean(storeId && target === storeId);
  // Only the open editor probes the relay. Library rows stay passive.
  const relayKey = checkRelay && target && !checkingLocal && !local ? `${accountStorageRevision()}:${target}` : null;
  const [relay, setRelay] = useState<{ key: string; available: boolean } | null>(null);
  useEffect(() => {
    if (!relayKey || !target) return;
    let canceled = false;
    void relayStoreCall<{ storeId?: string }>(target, "summary").then(
      (summary) => { if (!canceled) setRelay({ key: relayKey, available: summary?.storeId === target }); },
      () => { if (!canceled) setRelay({ key: relayKey, available: false }); },
    );
    return () => { canceled = true; };
  }, [relayKey, target]);

  if (artifact.storageHome !== "device" || local) return null;
  if (theirs) return THEIRS;
  if (checkingLocal || (relayKey && relay?.key !== relayKey)) return "checking" as const;
  if (relayKey && relay?.available) return null;
  // Inside an assistant only the open work asks its computer; a row can't tell, so it says nothing.
  if (availability === "out-of-reach") return checkRelay ? "Its computer isn't on, or Spectra for desktop isn't running there." : null;
  if (availability !== "ready") return bridgeUnavailableReason(availability);
  if (!storeId) return "Spectra for desktop isn't answering for this artifact.";
  return "This artifact is kept on another of your computers. Open it there, or move it to the cloud from that computer.";
}

/**
 * For a row in a list: the reason it can't open here, once that's actually
 * known. Backed up (every choice but keeping work only on the computer), an
 * away work still opens here, from its backup, so it is not shown as out of
 * reach: the editor says it is the backup.
 */
export function useDeviceWorkAwayNote(artifact: Placed | undefined) {
  const away = useDeviceWorkAway(artifact ?? {});
  const { isAuthenticated } = useConvexAuth();
  const settings = useQuery(api.deviceWorks.settings, isAuthenticated && artifact?.storageHome === "device" && !isTheirs(artifact) ? {} : "skip");
  if (away === "checking" || !away) return null;
  if (artifact && isTheirs(artifact)) return `It's kept on its owner's computer. ${THEIRS}`;
  return settings && settings.storage !== "device_only" ? null : away;
}

export function DeviceWorkAway({ title, reason, noBackup, owner }: { title: string; reason: string | "checking"; noBackup?: boolean; /** Someone else's: whose computer it is on. */ owner?: string }) {
  if (reason === "checking")
    return <EditorSkeleton type="work" note={`Reading ${title} from your computer`} />;
  return (
    <div className="relative flex h-full min-h-[240px] flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-[length:var(--text-title)] font-medium text-[var(--text-primary)]">{title} is on {owner ? whereKept({ owner }) : "your computer"}</p>
      <p className="max-w-[44ch] text-[var(--text-secondary)]">{reason}</p>
      {noBackup && !owner ? (
        <p className="max-w-[44ch] text-caption text-[var(--text-tertiary)]">
          There&apos;s no backup of it to edit here yet. Backups are made while it&apos;s on that computer, unless you chose to keep everything only there.
        </p>
      ) : null}
      {owner ? null : (
        <Link
          href="/connections/computers"
          className="rounded-control px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          Go to Computers
        </Link>
      )}
      <StudioExit />
    </div>
  );
}
