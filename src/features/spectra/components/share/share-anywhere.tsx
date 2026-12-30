"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { toast } from "@/components/ui/toast";
import { spectraBus } from "../../events";
import { whenSettled } from "../../shell/ready-part";
import { ShareDialog } from "../share-dialog-part";
import type { ShareableResourceType } from "./use-share-access";

/*
 * Share is one thing everywhere: an artifact's bar, a right click on it in the
 * Library, on Home or in a work, and a workspace's own menu all open the same
 * dialog, which stands over whatever page asked for it.
 */

export type ShareTarget = {
  resourceType: ShareableResourceType;
  resourceId: string;
  title: string;
  /** "device": kept on this computer, so it goes online with the first invitation or link. */
  storageHome?: string | null;
};

const useShareTarget = create<{ target: ShareTarget | null }>()(() => ({ target: null }));

export const openShare = (target: ShareTarget) => useShareTarget.setState({ target });

const refresh = () => spectraBus.emit("workspace.refreshRequested", {});

/* Others can't reach this computer, so an artifact kept on it moves online with
   the first invitation or link, never just because Share was opened (F18). */
async function moveOnline(target: ShareTarget) {
  try {
    const { moveWorkToCloud } = await import("../../bridge/device-works");
    await moveWorkToCloud(target.resourceId);
  } catch {
    throw new Error("Open Spectra for desktop on the computer that holds this artifact to share it.");
  }
  toast.info("Moved online so the people you share with can open it.");
  refresh();
  useShareTarget.setState({ target: { ...target, storageHome: undefined } });
}

export function ShareHost() {
  const target = useShareTarget((state) => state.target);
  useEffect(() => whenSettled(() => void ShareDialog.prepare()), []);
  if (!target) return null;
  return (
    <ShareDialog
      key={`${target.resourceType}:${target.resourceId}`}
      open
      resourceType={target.resourceType}
      resourceId={target.resourceId}
      title={target.title}
      onClose={() => useShareTarget.setState({ target: null })}
      onChanged={refresh}
      beforeShare={target.storageHome === "device" ? () => moveOnline(target) : undefined}
    />
  );
}
