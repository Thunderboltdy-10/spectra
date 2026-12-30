"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { useFollowLatest } from "../../../components/use-follow-latest";
import { ConversationGhost, ThreadConversation } from "../../../components/conversation-part";
import type { SpectraLiveExchange } from "../../../ai/use-spectra-run";
import { spectraBus } from "../../../events";
import { AwayLine } from "../away-project";
import { usePhone, usePhoneScene } from "../../../shell/phone";
import { ProjectPlace, useRepo } from "../island-place";
import { anythingUnsaved, placeOf } from "../place";
import { SideButton, usePanelBeside, useProjectsShown } from "../project-rail";
import type { CodeAt } from "../protocol";
import { placeOfApp, useRunApp } from "../run-app";
import type { CodeCard } from "../use-code";
import { ProjectSide, tabOf, type SideTab } from "./side";

/*
 * One project (docs/workspace/12-code.md): its chat, and nothing of its code
 * until the person asks for it. What it runs, its files, what changed and a
 * terminal open beside the chat.
 */

const NOWHERE: CodeAt = { project: "" };

const nothingUnsaved = (event: BeforeUnloadEvent) => {
  if (anythingUnsaved()) event.preventDefault();
};

export function ProjectPage({ card, cards, threadId, helper, live, menu, onOpen, onHome, onMain }: {
  card: CodeCard;
  cards: readonly CodeCard[];
  /** The chat shown: the project's, or a helper's. Null while it is being made. */
  threadId: string | null;
  helper: boolean;
  live: SpectraLiveExchange | null;
  menu: ReactNode;
  onOpen: (card: CodeCard) => void;
  onHome: () => void;
  onMain: () => void;
}) {
  const at: CodeAt = !card.projectId ? NOWHERE : card.copyId ? { copy: { projectId: card.projectId, copyId: card.copyId } } : { project: card.projectId };
  const place = placeOf(at);
  const view = useSyncExternalStore(place.subscribe, place.now, place.now);
  // A project without a folder here keeps its own panel: nothing of a folder is behind it.
  const [plain, setPlain] = useState<SideTab | null>(null);
  const tab = card.projectId ? tabOf(view.side) : plain;
  usePanelBeside(tab !== null);
  // On a phone the chat is a thread like any other: the field stands under it as its reply bar.
  usePhoneScene("thread", usePhone() && Boolean(threadId) && tab === null);
  const listed = useProjectsShown();
  const turnTo = (next: SideTab | null) => {
    if (!card.projectId) return setPlain(next);
    const last = view.files.at(-1);
    place.turnTo(next === "files" ? (last ? { path: last.path } : "files") : next);
  };
  const run = useRunApp(card);
  const version = `${card.working}:${card.changedAt}`;
  const { repo, setRepo, look } = useRepo(card, version);
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const { following, goToEnd } = useFollowLatest(scroll, content, { resetKey: threadId ?? card.artifactId, paused: false });

  // Files changed and not saved are asked about before the page goes, with the panel open or closed.
  useEffect(() => {
    window.addEventListener("beforeunload", nothingUnsaved);
    return () => window.removeEventListener("beforeunload", nothingUnsaved);
  }, []);

  // Ctrl+P finds a file, as in every editor. In a terminal it is the shell's own.
  useEffect(() => {
    if (!card.projectId) return;
    const find = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "p" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if ((event.target as Element | null)?.closest?.(".code-screen")) return;
      event.preventDefault();
      event.stopPropagation();
      place.turnTo("files");
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".code-files-search input")?.select());
    };
    window.addEventListener("keydown", find, true);
    return () => window.removeEventListener("keydown", find, true);
  }, [card.projectId, place]);

  // Started from the chat, or by a tool: it opens beside it, unless something else is open there. One that ran
  // already when this page first heard of it doesn't cover the chat.
  const { live: up } = run;
  const heard = card.about !== null;
  const wasUp = useRef<boolean | null>(null);
  const showApp = useEffectEvent(() => {
    if (tab === null) turnTo("app");
  });
  useEffect(() => {
    if (!heard) return;
    if (up && wasUp.current === false) showApp();
    wasUp.current = up;
  }, [heard, up]);

  const start = () => {
    turnTo("app");
    if (!run.live) void run.start();
  };
  // Its address there leads nowhere from here, so elsewhere it is the computer that is said.
  const address = run.live && card.app ? (card.computer && card.app.address ? card.computer.name : placeOfApp(card.app)) : null;
  const small = !card.placed;
  return (
    <div className="code-project" data-split-host="">
      <section className="code-chat" aria-label={card.title}>
        <header className="code-head">
          <SideButton />
          {listed && !helper ? null : <IconButton icon="arrowLeft" label={helper ? "Back to the project’s chat" : "All projects"} onClick={helper ? onMain : onHome} />}
          <h1 data-panel-title>{card.title}</h1>
          {helper ? <span className="code-head-note">A helper’s chat</span> : null}
          <span className="flex-1" />
          {small ? tab === "app" ? null : <Button size="sm" variant="secondary" onClick={() => setPlain("app")}><Icon name="play" size={14} />Open the app</Button>
            : tab === "app" ? null
            : address ? <button type="button" className="code-running" aria-label={`Running ${card.computer ? "on" : "at"} ${address}`} title={address} onClick={() => turnTo("app")}><i aria-hidden /><span>{address}</span></button>
            : card.projectId ? <Button size="sm" variant="secondary" className="code-start" aria-label={run.live ? "Starting" : "Start"} disabled={run.busy || !run.startable} title={run.startable ? undefined : "There is nothing to start yet"} onClick={start}><Icon name="play" size={14} /><span>{run.live ? "Starting" : "Start"}</span></Button>
            : null}
          {tab === null ? (
            <span className="code-head-ways">
              {!small && !card.projectId ? null : <IconButton icon="folderTree" label="Files" shortcut={card.projectId ? "Control+P" : undefined} onClick={() => turnTo("files")} />}
              {card.projectId ? <IconButton icon="compare" label={repo?.changed ? `Changes in ${repo.changed} ${repo.changed === 1 ? "file" : "files"}` : "Changes"} onClick={() => turnTo("changes")} /> : null}
              {card.projectId ? <IconButton icon="terminal" label="Terminal" onClick={() => turnTo("terminal")} /> : null}
            </span>
          ) : null}
          {menu}
        </header>
        {card.away ? <AwayLine artifactId={card.artifactId} name={card.title} computer={card.away} near={card.near} why={card.why} id={card.awayId} /> : null}
        <div ref={scroll} className="code-scroll spectra-thin-scrollbar">
          <div ref={content} className="code-column">
            {threadId ? (
              <ThreadConversation
                key={threadId}
                threadId={threadId}
                liveExchange={live}
                onOpenArtifact={(id) => (id === card.artifactId ? turnTo(card.projectId ? "files" : "app") : void spectraBus.command("work.open", { workId: id, surface: "panel" }))}
              />
            ) : <ConversationGhost />}
          </div>
        </div>
        {following ? null : <Button variant="secondary" size="sm" className="code-to-end" onClick={goToEnd}>Go to the end</Button>}
      </section>
      {tab ? <ProjectSide card={card} place={place} view={view} tab={tab} run={run} repo={repo} version={version} onRepo={look} onTab={turnTo} /> : null}
      <ProjectPlace card={card} cards={cards} repo={repo} onRepo={setRepo} onOpen={onOpen} onHome={onHome} />
    </div>
  );
}
