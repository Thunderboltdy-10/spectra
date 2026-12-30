"use client";

import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { PanelTabs, type PanelTab } from "@/components/ui/side-panel";
import { StudioSplitShell } from "../../../components/artifact-studio-shell";
import { AppView } from "../app-view";
import { AwayProject } from "../away-project";
import { type Place, type PlaceView } from "../place";
import type { CodeRepo } from "../protocol";
import type { Running } from "../run-app";
import { SmallProject } from "../small-project";
import type { CodeCard } from "../use-code";
import { Changes } from "./changes";
import { Files } from "./files";
import { Terminals } from "./terminals";

export type SideTab = "app" | "files" | "changes" | "terminal";
export const tabOf = (side: PlaceView["side"]): SideTab | null => (typeof side === "object" ? (side ? "files" : null) : side);

const TABS: Record<SideTab, PanelTab> = {
  app: { id: "app", label: "App", icon: "play" },
  files: { id: "files", label: "Files", icon: "folderTree" },
  changes: { id: "changes", label: "Changes", icon: "compare" },
  terminal: { id: "terminal", label: "Terminal", icon: "terminal" },
};

const WIDTH = "spectra:code:panel";
const FIRST_WIDTH = 620;

/** Beside a project's chat: what it runs, what it is made of, what changed, and the person's own terminal. Closed to begin with. */
export function ProjectSide({ card, place, view, tab, run, repo, version, onRepo, onTab }: { card: CodeCard; place: Place; view: PlaceView; tab: SideTab; run: Running; repo: CodeRepo | null; version: string; onRepo: () => void; onTab: (tab: SideTab | null) => void }) {
  const search = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(FIRST_WIDTH);
  useEffect(() => {
    try {
      const kept = Number(localStorage.getItem(WIDTH));
      if (kept >= 360) setWidth(kept);
    } catch {}
  }, []);
  const widen = (next: number) => {
    setWidth(next);
    try {
      localStorage.setItem(WIDTH, String(Math.round(next)));
    } catch {}
  };
  const folder = Boolean(card.projectId);
  // Only what is on this page is looked at on the computer.
  useEffect(() => {
    if (!folder) return;
    const seen = () => place.setFront(!document.hidden);
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      place.setFront(false);
    };
  }, [folder, place]);
  const tabs = (folder ? (["app", "files", "changes", "terminal"] as const) : (["app", "files"] as const)).map((id) => (id === "changes" && repo?.changed ? { ...TABS[id], count: repo.changed } : TABS[id]));
  return (
    <StudioSplitShell width={width} onWidthChange={widen} minWidth={360} contentReserve={400} ariaLabel={`Beside the chat of ${card.title}`}>
      <div className="code-panel" data-autocorrect="off">
        <div className="code-panel-top">
          <PanelTabs words label="Beside the chat" tabs={tabs} value={tab} onChange={(id) => onTab(id as SideTab)} className="mt-0 flex-1 border-0 pb-0" />
          <IconButton icon="close" size="compact" label="Close the panel" onClick={() => onTab(null)} />
        </div>
        {!folder && card.placed ? <AwayProject artifactId={card.artifactId} name={card.title} computer={card.away ?? ""} why={card.why} id={card.awayId} />
          : !folder ? <SmallProject key={card.artifactId} artifactId={card.artifactId} home={tab === "files" ? "files" : "app"} onClose={() => onTab(null)} />
          : tab === "app" ? <AppView run={run} title={card.title} />
          : tab === "files" ? <Files place={place} view={view} search={search} />
          : tab === "changes" ? <Changes card={card} repo={repo} version={version} onRepo={onRepo} onOpen={place.open} />
          : <Terminals place={place} view={view} on={card.computer?.name} />}
      </div>
    </StudioSplitShell>
  );
}
