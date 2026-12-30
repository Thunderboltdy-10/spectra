"use client";

import { useConvex, useMutation } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { loadBridgeStatusCache } from "../../bridge/client";
import { getSpectraArtifacts } from "../../data/api";
import { isSavedVisual } from "../../../../../shared/saved-visual";
import { useTreeActions } from "../../organization/tree-client";
import { projectItemContent, projectItemSummary } from "../project-item";
import { askCode, type CodeProject } from "./protocol";

/*
 * Every project has its item in the Library. For a folder on a computer that
 * item says its name and which computer, and nothing that is in it: its files
 * are read from the folder when it is opened there.
 */

/** Where a project's folder is, as the account knows it: which computer, never which folder. `elsewhere`: another one than this. */
export function placeHere(projectId: string, elsewhere?: { id: string; name: string } | null) {
  if (elsewhere) return { projectId, computer: elsewhere.name, computerId: elsewhere.id };
  const status = loadBridgeStatusCache();
  return { projectId, computer: status?.deviceName ?? "", ...(status?.deviceId ? { computerId: status.deviceId } : {}) };
}

/** Gives a project its item in the Library, or finds the one it has. One page at a time does it, so none gets two. */
export function useLibraryItem() {
  const convex = useConvex();
  const create = useMutation(api.spectraArtifacts.create);
  const set = useMutation(api.codeProjects.set);
  return useCallback(
    async (projectId: string, elsewhere?: { id: string; name: string } | null): Promise<string> =>
      await navigator.locks.request("spectra:code:library", async () => {
        const project = (await askCode("state", {}, { computer: elsewhere?.id ?? null })).projects.find((one) => one.id === projectId);
        if (!project) throw new Error("That project isn’t on this computer any more.");
        const place = placeHere(projectId, elsewhere);
        // Spectra may have made its item from a chat, which the computer doesn't know of.
        const known = project.library ?? (await convex.query(api.codeProjects.list, {})).find((one) => one.place?.projectId === projectId)?.artifactId;
        const made = String(known ?? (await create({ blueprintKey: "code", title: project.name, summary: projectItemSummary(place.computer), content: projectItemContent(projectId, place.computer), source: "manual", parentNodeId: "root" })).artifactId);
        // Another page or a chat may have been first: then its item is the project's.
        const artifactId = String((await set({ artifactId: made as Id<"spectraArtifacts">, place }))?.artifactId ?? made);
        if (project.library !== artifactId) await askCode("set-project", { projectId, library: artifactId }, { computer: elsewhere?.id ?? null });
        return artifactId;
      }),
    [convex, create, set],
  );
}

/** The projects whose place the account knows. One on a computer that isn't connected any more has none. */
export function knownProjects(rows: ReadonlyArray<{ artifactId: string; place?: { computerId?: string } | null }>, devices: ReadonlyArray<{ _id: string }> | undefined): ReadonlySet<string> {
  const gone = (id?: string) => Boolean(id && devices && !devices.some((device) => device._id === id));
  return new Set(rows.filter((row) => !gone(row.place?.computerId)).map((row) => row.artifactId));
}

/** Projects without an item, or that the account doesn't know as projects yet, get both. `known` is null until it was read. */
export function useProjectsInLibrary(projects: readonly CodeProject[], known: ReadonlySet<string> | null) {
  const give = useLibraryItem();
  const missing = known ? projects.filter((project) => !project.library || !known.has(project.library)).map((project) => project.id).join(" ") : "";
  useEffect(() => {
    if (!missing) return;
    // Offline, the computer away, or its item in the Trash: it gets its place the next time the page opens.
    void (async () => {
      for (const id of missing.split(" ")) await give(id).catch(() => undefined);
    })();
  }, [give, missing]);
}

/** Taken off the Code page, its item goes to the Library's trash. */
export function useLeaveLibrary() {
  const convex = useConvex();
  const { trash } = useTreeActions();
  return useCallback(async (artifactId: string) => {
    const placement = await convex.query(api.orgTree.placementForSource, { kind: "work", sourceId: artifactId });
    if (placement) await trash([placement.node.nodeId]);
  }, [convex, trash]);
}

export type SmallProjectRow = { id: string; title: string; updatedAt: number };

/** The small projects: code kept in Spectra, which runs in the browser. Visuals saved from chats belong to the Library alone. */
export function useSmallProjects() {
  const [found, setFound] = useState<readonly SmallProjectRow[] | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    getSpectraArtifacts({ blueprintKey: "code", signal: request.signal }).then(
      ({ artifacts }) => setFound(artifacts.filter((artifact) => !isSavedVisual(artifact)).map((artifact) => ({ id: artifact._id, title: artifact.title, updatedAt: artifact.updatedAt }))),
      () => request.signal.aborted || setFound((now) => now ?? []),
    );
    return () => request.abort();
  }, [asked]);
  return { small: found, look: useCallback(() => setAsked((times) => times + 1), []) };
}
