"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EmptyState, LoadingRows } from "@/components/ui/page-state";
import { PanelTabs } from "@/components/ui/side-panel";
import { api } from "../../../../../convex/_generated/api";
import { useBridgeAvailability } from "../../bridge/availability";
import type { CodeContent } from "../../code/model";
import { AppView } from "../../code/projects/app-view";
import { projectHref } from "../../code/projects/available";
import { AwayProject } from "../../code/projects/away-project";
import { useRunApp } from "../../code/projects/run-app";
import { useComputers } from "../../code/projects/afar/computers";
import { codeStore, EMPTY_VIEW } from "../../code/projects/store";
import { useAuthedArgs } from "../../data/use-authed-args";
import { useSideQuery } from "../../data/use-kept-query";
import { useSpectraRouter } from "../../hooks/use-spectra-router";
import { CodeHomeContext, runsHere, wordsOf } from "./code-home";
import { ProjectFace } from "./project-face";

/*
 * A code project in the Library (docs/workspace/12-code.md, "In the Library"):
 * its app, its README, and the way to where it is worked on. Its files are on
 * the Code page.
 */

type Shown = "app" | "readme";
const TABS = [
  { id: "app", label: "App", icon: "play" as const },
  { id: "readme", label: "README", icon: "document" as const },
];

/** A project kept in Spectra runs in the browser, once someone starts it. */
function SmallApp({ content, children }: { content: CodeContent; children: ReactNode }) {
  const [on, setOn] = useState(false);
  if (on) return <CodeHomeContext value="app">{children}</CodeHomeContext>;
  return (
    <div className="code-app" data-state="off" data-large>
      <div className="code-app-start">
        {runsHere(content) ? (
          <>
            <Button variant="primary" className="code-app-button" onClick={() => setOn(true)}><Icon name="play" size={18} />Start</Button>
            <p>It opens right here.</p>
          </>
        ) : (
          <EmptyState compact icon="play" title="Nothing to start yet" detail="Once there is something to run, it starts here." />
        )}
      </div>
    </div>
  );
}

/** One in a folder runs on the computer that has it. */
function FolderApp({ artifactId, title, folder }: { artifactId: string; title: string; folder: NonNullable<CodeContent["project"]> }) {
  const availability = useBridgeAvailability();
  const here = availability === "ready";
  useEffect(() => (here ? codeStore.follow() : undefined), [here]);
  const view = useSyncExternalStore(codeStore.subscribe, codeStore.now, () => EMPTY_VIEW);
  const kept = useSideQuery(api.codeProjects.get, useAuthedArgs({ artifactId }));
  // Brought to another computer, it has a folder there under another name.
  const projectId = kept?.place?.projectId ?? folder.id;
  const found = here && view.projects.some((project) => project.id === projectId);
  // On another computer of theirs, it is asked there.
  const at = kept?.place?.computerId;
  const computer = useMemo(() => (at && availability !== "checking" && !(here && (view.phase === "starting" || found)) ? { id: String(at), name: kept?.place?.computer || "your computer" } : null), [at, availability, found, here, kept?.place?.computer, view.phase]);
  const there = useComputers(useMemo(() => (computer ? [{ id: computer.id, seen: 0 }] : []), [computer])).get(computer?.id ?? "");
  const afar = there && there.phase !== "off" && there.code.projects.some((project) => project.id === projectId) ? there.code : null;
  const known = afar ?? view;
  const run = useRunApp({ projectId, about: known.kinds[projectId] ?? null, app: known.apps[projectId] ?? null, start: kept?.start ?? null, computer: afar ? computer : null });
  if ((here && view.phase === "starting") || (!afar && (there?.phase === "joining" || (there?.phase === "ready" && there.code.phase === "starting")))) return <LoadingRows count={2} label="Looking for the project" />;
  if (!found && !afar) return <AwayProject artifactId={artifactId} name={title} computer={kept?.place?.computer || folder.computer} why={there && there.phase !== "ready" ? there.phase : null} id={computer?.id} />;
  return <AppView run={run} title={title} large />;
}

export function LibraryProject({ artifactId, title, content, children }: { artifactId: string; title: string; content: CodeContent; /** What runs a project kept in Spectra. */ children: ReactNode }) {
  const router = useSpectraRouter();
  const [shown, setShown] = useState<Shown>(() => (!content.project && !runsHere(content) && wordsOf(content) ? "readme" : "app"));
  return (
    <div className="code-library">
      <div className="code-library-top">
        <PanelTabs words label="The project" tabs={TABS} value={shown} onChange={(id) => setShown(id as Shown)} className="mt-0 flex-1 border-0 pb-0" />
        <Button variant="primary" className="code-library-open" onClick={() => router.push(projectHref(artifactId))}><Icon name="code" size={15} />Open in Code</Button>
      </div>
      <div className="code-library-body">
        {shown === "readme" ? <ProjectFace content={content} artifactId={artifactId} name={title} />
          : content.project ? <FolderApp artifactId={artifactId} title={title} folder={content.project} />
          : <SmallApp content={content}>{children}</SmallApp>}
      </div>
    </div>
  );
}
