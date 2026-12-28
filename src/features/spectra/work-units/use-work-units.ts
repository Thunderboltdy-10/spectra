"use client";

import { useMemo } from "react";
import { useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { suggestFolderName } from "../../../../shared/folder-name";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { spectraBus } from "../events";
import { useLastAnswer } from "../data/use-last-answer";
import { closeSetOfWork, type SetWork } from "../panes/library-sets";
import { finishOff, finishWaits, papersOnPage, seeAtHome } from "./finish/finish-store";
import { continueWork, nameWork, useOpenWork } from "./open-work";
import { workFailure, type WorkRole, type WorkUnitRead } from "./work-unit-model";

export type WorkEdit = FunctionArgs<typeof api.workUnits.update>["edits"][number];
type Arrangement = FunctionArgs<typeof api.workUnits.saveArrangement>["arrangement"];

/** Every work of theirs, the ones touched last first. */
export const useWorkUnits = (on = true): WorkUnitRead[] | undefined =>
  useLastAnswer(on ? "works" : null, useQuery(api.workUnits.list, useAuthedArgs(on ? {} : "skip")) as WorkUnitRead[] | undefined);
/** One of them; null once it is no longer there. */
export const useWorkUnit = (id: string | null | undefined): WorkUnitRead | null | undefined => useQuery(api.workUnits.open, useAuthedArgs(id ? { workUnitId: id } : "skip"));

const linksOf = (artifacts: readonly SetWork[]) => artifacts.map(({ id }) => ({ artifactId: id as Id<"spectraArtifacts"> }));

/** What a work made of several things is called until someone names it. */
export function suggestWorkName(titles: readonly string[]) {
  const name = suggestFolderName(titles);
  return name === "New folder" ? "New work" : name;
}

export function useWorkUnitActions() {
  const start = useMutation(api.workUnits.start);
  const update = useMutation(api.workUnits.update);
  const remove = useMutation(api.workUnits.remove);
  const restore = useMutation(api.workUnits.restore);
  const saveArrangement = useMutation(api.workUnits.saveArrangement);
  return useMemo(() => {
    const attempt = async <T,>(failed: string, act: () => Promise<T>): Promise<T | null> => {
      try {
        const done = await act();
        spectraBus.emit("works.changed", {});
        return done;
      } catch (error) {
        toast.error(workFailure(error, failed));
        return null;
      }
    };
    const edit = (id: string, edits: WorkEdit[], failed = "That change was not saved.") =>
      attempt(failed, () => update({ workUnitId: id as Id<"workUnits">, edits }));
    return {
      edit,
      /** Makes one now. The key makes a second press, or a retry, the same work. */
      start: (work: { title: string; goal?: string; artifacts: readonly SetWork[]; arrangement?: Arrangement; dueDay?: string; dueTime?: string }, key: string = crypto.randomUUID()) =>
        attempt("That work was not started.", () =>
          start({ title: work.title, ...(work.goal ? { goal: work.goal } : {}), links: linksOf(work.artifacts), ...(work.arrangement ? { arrangement: work.arrangement } : {}), ...(work.dueDay ? { dueDay: work.dueDay, ...(work.dueTime ? { dueTime: work.dueTime } : {}) } : {}), key }),
        ),
      /** Makes one of things already chosen, and opens it with its name ready to change. */
      startFrom: async (artifacts: readonly SetWork[]) => {
        const unit = await attempt("That work was not started.", () => start({ title: suggestWorkName(artifacts.map(({ title }) => title)), links: linksOf(artifacts), key: crypto.randomUUID() }));
        if (!unit) return;
        nameWork(unit.workUnitId);
        continueWork(unit.workUnitId, "overview");
      },
      /** What was laid beside its own things becomes part of it; said only when it was not already. */
      join: async (unit: { id: string; title: string }, artifacts: readonly SetWork[]) => {
        const links = linksOf(artifacts).map((link) => ({ ...link, role: "material" as const }));
        const saved = await edit(unit.id, [{ kind: "add_links", links }], "That stays open, but is not kept in this work.");
        if (!saved || saved.status !== "saved" || !(saved.changed as readonly string[]).includes("links")) return;
        toast.message(`${artifacts.length === 1 ? artifacts[0]!.title : `${artifacts.length} artifacts`} joined ${unit.title}.`, {
          action: { label: "Undo", onClick: () => void edit(unit.id, [{ kind: "remove_links", artifactIds: links.map((link) => link.artifactId) }]) },
        });
      },
      add: async (unit: { id: string; title: string }, artifacts: readonly SetWork[]) => {
        if (!artifacts.length) {
          toast.message("A work holds artifacts. Folders, spaces and threads stay where they are.");
          return;
        }
        const links = linksOf(artifacts).map((link) => ({ ...link, role: "material" as const }));
        if (!(await edit(unit.id, [{ kind: "add_links", links }], "Those were not added."))) return;
        toast.success(`Added ${artifacts.length === 1 ? artifacts[0]!.title : `${artifacts.length} artifacts`} to ${unit.title}.`, {
          action: { label: "Undo", onClick: () => void edit(unit.id, [{ kind: "remove_links", artifactIds: links.map((link) => link.artifactId) }]) },
        });
      },
      /** It leaves the work and nothing else happens to it. It isn't offered for this work again, unless this is undone. */
      takeOut: async (unit: { id: string; title: string }, artifact: { id: string; title: string; role?: WorkRole }) => {
        const artifactId = artifact.id as Id<"spectraArtifacts">;
        if (!(await edit(unit.id, [{ kind: "remove_links", artifactIds: [artifactId] }, { kind: "not_for", artifactIds: [artifactId] }]))) return false;
        toast.success(`${artifact.title} is no longer in ${unit.title}. It is still in your Library.`, {
          action: { label: "Undo", onClick: () => void edit(unit.id, [{ kind: "add_links", links: [{ artifactId, role: artifact.role ?? "material" }] }]) },
        });
        return true;
      },
      setStatus: async (unit: { id: string; title: string }, status: "active" | "completed") => {
        // It closes in the Library, where it is kept: what is open in it goes there from here.
        if (status === "completed") finishWaits(unit.id);
        const saved = await edit(unit.id, [{ kind: "set_status", status }]);
        if (!saved || saved.status !== "saved") return finishOff(unit.id);
        if (status === "active") finishOff(unit.id);
        else {
          const ownPage = useOpenWork.getState().front?.id === unit.id;
          finishWaits(unit.id, papersOnPage(saved.unit as WorkUnitRead, ownPage));
          if (ownPage) seeAtHome(unit.id);
        }
        toast.success(status === "completed" ? `${unit.title} is completed. Its chat stays.` : `${unit.title} is in progress again.`, {
          action: { label: "Undo", onClick: () => {
            if (status === "completed") finishOff(unit.id);
            else finishWaits(unit.id);
            void edit(unit.id, [{ kind: "set_status", status: status === "completed" ? "active" : "completed" }]);
          } },
        });
      },
      bringBack: async (unit: { id: string; title: string }) => {
        if (!(await attempt("That work did not come back.", () => restore({ workUnitId: unit.id as Id<"workUnits"> })))) return;
        spectraBus.emit("threads.changed", {});
        toast.success(`${unit.title} is back, with its chat.`);
      },
      remove: async (unit: { id: string; title: string }) => {
        const workUnitId = unit.id as Id<"workUnits">;
        const gone = await attempt("That work was not removed.", () => remove({ workUnitId }));
        if (gone) {
          closeSetOfWork(unit.id);
          spectraBus.emit("threads.changed", {});
          toast.success(`Removed ${unit.title}. Its artifacts stay where they are, and it can be restored from Trash for 30 days.`, {
            action: { label: "Undo", onClick: () => void attempt("That work did not come back.", () => restore({ workUnitId })).then((back) => back && spectraBus.emit("threads.changed", {})) },
          });
        }
        return Boolean(gone);
      },
      /** Quietly: losing where something was left is not worth a message. */
      keepArrangement: (id: string, arrangement: Arrangement) => void saveArrangement({ workUnitId: id as Id<"workUnits">, arrangement }).catch(() => undefined),
    };
  }, [remove, restore, saveArrangement, start, update]);
}
