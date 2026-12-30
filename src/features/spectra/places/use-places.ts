"use client";

import { useMemo } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { spectraBus } from "../events";
import type { SetWork } from "../panes/library-sets";
import { useWorkUnits } from "../work-units/use-work-units";
import type { WorkUnitRead } from "../work-units/work-unit-model";

/*
 * Folders and works shared with people (docs/workspace/11, "Folders and
 * works"), as the Library reads them and what a person may do in them.
 * Who may open what is the server's to say (convex/placeAccess.ts).
 */

export type SharedFolder = NonNullable<FunctionReturnType<typeof api.sharedPlaces.folder>>;
export type SharedFolderCard = FunctionReturnType<typeof api.sharedPlaces.foldersWithMe>[number];
export type PlacePerson = { accountId: string; name: string; avatarUrl?: string; level: "read" | "modify"; owner: boolean; me: boolean };

export const useFoldersWithMe = (on = true): readonly SharedFolderCard[] => useQuery(api.sharedPlaces.foldersWithMe, useAuthedArgs(on ? {} : "skip")) ?? [];
/** The works others shared with this person. */
export function useWorksWithMe(on = true): readonly WorkUnitRead[] {
  const works = useWorkUnits(on);
  return useMemo(() => (on ? (works ?? []).filter((unit) => unit.shared && !unit.shared.mine) : []), [on, works]);
}
/** A shared folder as this person sees it. Null: it isn't shared, or not any more. */
export const useSharedFolder = (folderId: string | null | undefined): SharedFolder | null | undefined => useQuery(api.sharedPlaces.folder, useAuthedArgs(folderId ? { folderId } : "skip"));

const several = (things: readonly unknown[], one: string) => (things.length === 1 ? one : `${things.length} artifacts`);

export function usePlaceActions() {
  const put = useMutation(api.sharedPlaces.put);
  const takeOut = useMutation(api.sharedPlaces.takeOut);
  const setPrivate = useMutation(api.sharedPlaces.setPrivate);
  const leave = useMutation(api.sharedPlaces.leave);
  return useMemo(() => {
    const attempt = async <T,>(failed: string, act: () => Promise<T>): Promise<T | null> => {
      try {
        return await act();
      } catch (error) {
        toast.error(describeFailure(error, { fallback: failed }).message);
        return null;
      }
    };
    const out = (type: "folder" | "space", id: string, artifact: { id: string; title: string }) =>
      attempt("It is still there.", () => takeOut({ type, id, artifactId: artifact.id as Id<"spectraArtifacts"> }));
    return {
      /** Things of their own, put where the others can open them. They stay in their Library. */
      put: async (type: "folder" | "space", place: { id: string; name: string }, artifacts: readonly SetWork[]) => {
        const done = await attempt("Those were not added.", () => put({ type, id: place.id, artifactIds: artifacts.map(({ id }) => id as Id<"spectraArtifacts">) }));
        if (!done) return false;
        if (!done.added.length) {
          toast.message(`Only something of your own can go in ${place.name}.`);
          return false;
        }
        const added = artifacts.filter(({ id }) => (done.added as string[]).includes(id));
        toast.success(`${several(added, added[0]?.title ?? "It")} ${added.length === 1 ? "is" : "are"} in ${place.name} now, for everyone in it.`, {
          action: { label: "Undo", onClick: () => void Promise.all(added.map((artifact) => out(type, place.id, artifact))) },
        });
        return true;
      },
      takeOut: async (type: "folder" | "space", place: { id: string; name: string }, artifact: { id: string; title: string; mine: boolean }) => {
        if ((await out(type, place.id, artifact))?.takenOut)
          toast.success(artifact.mine ? `${artifact.title} is yours alone again.` : `${artifact.title} is no longer in ${place.name}.`);
      },
      /** Keeps things in a shared folder to their owner, or lets the others see them again. */
      keepPrivate: async (nodes: readonly { nodeId: string; name: string }[], kept: boolean) => {
        const nodeIds = nodes.map(({ nodeId }) => nodeId as Id<"orgNodes">);
        const done = await attempt(kept ? "The others can still see it." : "It is still yours alone.", () => setPrivate({ nodeIds, private: kept }));
        if (!done?.changed) return;
        const what = nodes.length === 1 ? nodes[0]!.name : `${done.changed} things`;
        toast.success(kept ? `Only you can see ${what} now.` : `Everyone in the folder can see ${what} now.`, {
          action: { label: "Undo", onClick: () => void attempt("That did not change back.", () => setPrivate({ nodeIds, private: !kept })) },
        });
      },
      leave: async (type: "folder" | "work", place: { id: string; name: string }) => {
        if (!(await attempt("You are still in it.", () => leave({ type, id: place.id })))?.left) return false;
        if (type === "work") {
          spectraBus.emit("works.changed", {});
          spectraBus.emit("threads.changed", {});
        }
        toast.success(`You left ${place.name}. What you put in it is yours alone again.`);
        return true;
      },
    };
  }, [leave, put, setPrivate, takeOut]);
}
