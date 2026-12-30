"use client";

import { useEffect } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { useBridgeAvailability } from "../bridge/availability";
import { useDeviceState } from "../bridge/device-works";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";

/*
 * Others can't reach this computer, so what is in a shared place is kept online
 * (docs/workspace/11, "Folders and works"). It goes there by itself, with no
 * page open (convex/placeOnlineShared.ts); here is only what is said about it.
 */

type Kept = NonNullable<FunctionReturnType<typeof api.sharedPlaces.keptOnComputer>>;
export const useKeptOnComputer = (type: "folder" | "work" | "space", id: string | null | undefined): Kept | null | undefined => useQuery(api.sharedPlaces.keptOnComputer, useAuthedArgs(id ? { type, id } : "skip"));

const many = (count: number, one: string) => (count === 1 ? one : `${count} artifacts`);

/** What they make is kept on a computer, so putting it in a shared place moves it. */
export function useKeepsOnComputer() {
  const { storage, storageKnown, storeId } = useDeviceState();
  return storageKnown && storage !== "cloud" && storeId !== null;
}

/** Places this page has asked about, with what was still on a computer then. */
const asked = new Set<string>();

/** In a shared place's head: what the others are waiting for, and why. */
export function KeptForNow({ type, id }: { type: "folder" | "work" | "space"; id: string }) {
  const kept = useKeptOnComputer(type, id);
  const { storeId } = useDeviceState();
  const ready = useBridgeAvailability() === "ready";
  const sendOnline = useMutation(api.sharedPlaces.sendOnline);
  const held = kept?.shared ? kept.held : null;
  const which = held?.length ? `${type}:${id}:${held.map(({ artifactId }) => artifactId).join()}` : "";
  // There since before Spectra noticed by itself: its computer is told now.
  useEffect(() => {
    if (!which || asked.has(which)) return;
    asked.add(which);
    void sendOnline({ type, id }).catch(() => undefined);
  }, [id, sendOnline, type, which]);
  if (!held?.length) return null;
  const one = held.length === 1;
  const here = ready && held.every((work) => work.storeId === storeId);
  return (
    <span className="place-head-note">
      {here
        ? `${many(held.length, held[0]!.title)} ${one ? "is" : "are"} on ${one ? "its" : "their"} way online, so the others can open ${one ? "it" : "them"}.`
        : `${many(held.length, held[0]!.title)} ${one ? "is" : "are"} still on your computer. The others can open ${one ? "it" : "them"} once Spectra for desktop is open there.`}
    </span>
  );
}
