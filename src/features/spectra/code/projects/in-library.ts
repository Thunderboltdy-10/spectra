"use client";

import { useConvex, useMutation } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../../../convex/_generated/api";
import { loadBridgeStatusCache } from "../../bridge/client";
import { getSpectraArtifacts } from "../../data/api";
import { isSavedVisual } from "../../../../../shared/saved-visual";
import { useTreeActions } from "../../organization/tree-client";
import { normalizeCodeContent } from "../model";
import { askCode, type CodeProject } from "./protocol";

/*
 * Every project has its item in the Library. For a folder on a computer that
 * item says its name and which computer, and nothing that is in it: its files
 * are read from the folder when it is opened there.
 */

export function projectContent(project: Pick<CodeProject, "id">, computer: string) {
  const words = `This project is in a folder on ${computer || "a computer"}. Open it on the Code page there.\n`;
  return {
    ...normalizeCodeContent({ runtime: "none", files: [{ id: "about", path: "README.md", source: words }], visualisation: { enabled: false } }),
    project: { id: project.id, computer },
  };
}

/** Gives the projects that have no item in the Library theirs. One page at a time does it, so none gets two. */
export function useProjectsInLibrary(projects: readonly CodeProject[]) {
  const create = useMutation(api.spectraArtifacts.create);
  const missing = projects.filter((project) => !project.library).map((project) => project.id).join(" ");
  useEffect(() => {
    if (!missing) return;
    const give = async () => {
      const { projects: now } = await askCode("state", {});
      for (const project of now.filter((one) => !one.library)) {
        const computer = loadBridgeStatusCache()?.deviceName ?? "";
        const { artifactId } = await create({ blueprintKey: "code", title: project.name, summary: `In a folder on ${computer || "a computer"}`, content: projectContent(project, computer), source: "manual", parentNodeId: "root" });
        await askCode("set-project", { projectId: project.id, library: String(artifactId) });
      }
    };
    // Offline, or the computer is away: it gets its place the next time the page opens.
    void navigator.locks.request("spectra:code:library", give).catch(() => undefined);
  }, [missing, create]);
}

/** Taken off the Code page, its item goes to the Library's trash. */
export function useLeaveLibrary() {
  const convex = useConvex();
  const { trash } = useTreeActions();
  return async (project: CodeProject) => {
    if (!project.library) return;
    const placement = await convex.query(api.orgTree.placementForSource, { kind: "work", sourceId: project.library });
    if (placement) await trash([placement.node.nodeId]);
  };
}

export type SmallProjectRow = { id: string; title: string; visual: boolean };

/**
 * The small projects: code kept in Spectra, which runs in the browser. Visuals
 * saved from chats belong to the Library, so one is here only while it is open.
 */
export function useSmallProjects(folders: readonly CodeProject[], openId: string | null) {
  const [found, setFound] = useState<readonly SmallProjectRow[]>([]);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    getSpectraArtifacts({ blueprintKey: "code", signal: request.signal }).then(
      ({ artifacts }) => setFound(artifacts.map((artifact) => ({ id: artifact._id, title: artifact.title, visual: isSavedVisual(artifact) }))),
      () => undefined,
    );
    return () => request.abort();
  }, [asked]);
  const linked = new Set(folders.map((project) => project.library));
  const small = found.filter((one) => !linked.has(one.id) && (!one.visual || one.id === openId));
  return { small, look: useCallback(() => setAsked((times) => times + 1), []) };
}
