"use client";

import { useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { EmptyState, LoadingRows } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import { useSpectraRun } from "../../ai/use-spectra-run";
import { threadHref } from "../../chat/home-routes";
import { useAuthedArgs } from "../../data/use-authed-args";
import { spectraBus } from "../../events";
import type { SpectraCommandOutcome } from "../../events/contracts";
import { useProvideIslandEngine, type SpectraRunEngine } from "../../island/engine";
import { ChooseFolder } from "./afar/choose-folder";
import { AttributionDialog } from "./attribution";
import { projectHref } from "./available";
import { BackupDialog } from "./backup-dialog";
import { goWithinCode } from "./go-within";
import { Repositories } from "./github/repositories";
import { cardMenu, type CardAction } from "./card-menu";
import { CodeHome } from "./home/code-home";
import { useLeaveLibrary } from "./in-library";
import { NewProjectMenu } from "./new-project";
import { forgetPlace } from "./place";
import { ProjectPage } from "./project/project-page";
import { WithProjects } from "./project-rail";
import { askCode } from "./protocol";
import { sentence, useCode, useNewProject, type AComputer, type CodeCard, type Opened } from "./use-code";

/*
 * Code (docs/workspace/12-code.md): the home with what was used and the
 * projects, and one project with its chat. This part stays while the person
 * goes between them, and with it the run they started: what is said on the
 * home makes the project and is the first thing said in it.
 */

export function CodePage() {
  const params = useSearchParams();
  // `artifact` is what older addresses said.
  const asked = params.get("project") ?? params.get("artifact");
  const chat = params.get("chat");
  const code = useCode();
  const making = useNewProject(code.here, code.target, code.nearest);
  const leaveLibrary = useLeaveLibrary();
  const [acting, setActing] = useState<{ action: CardAction; card: CodeCard } | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** The other computer a folder is being chosen on. */
  const [folderOn, setFolderOn] = useState<AComputer | null>(null);
  const [removing, setRemoving] = useState(false);
  /** Just made: its row is on its way from the account. */
  const [made, setMade] = useState<Opened | null>(null);

  const { cards, projects, read, look } = code;
  const card = useMemo(() => {
    if (!asked) return null;
    // Addresses from before said the folder's id.
    const artifactId = projects.find((project) => project.id === asked)?.library ?? asked;
    const known = cards.find((one) => one.artifactId === artifactId);
    if (known) return known;
    return made?.artifactId === artifactId
      ? ({ artifactId, title: made.title, threadId: made.threadId, projectId: null, placed: false, away: null, near: false, about: null, app: null, repository: null, start: null, mode: "edits", copyId: null, last: null, working: false, helpers: 0, changedAt: 0, begunAt: null, look: null } satisfies CodeCard)
      : null;
  }, [asked, cards, made, projects]);

  const open = useCallback((one: { artifactId: string }) => goWithinCode(projectHref(one.artifactId)), []);
  const opened = useCallback((one: Opened) => {
    setMade(one);
    open(one);
  }, [open]);
  const home = useCallback(() => goWithinCode("/code"), []);
  const closeFolder = useCallback(() => setFolderOn(null), []);

  // One that was never opened here gets its chat now.
  const { chatOf } = making;
  const chatless = card && !card.threadId && made?.artifactId !== card.artifactId ? card.artifactId : null;
  useEffect(() => {
    if (!chatless) return;
    let live = true;
    chatOf(chatless).then((got) => live && setMade(got), (error: unknown) => live && toast.error("Its chat couldn’t be opened", { description: sentence(error) }));
    return () => void (live = false);
  }, [chatOf, chatless]);
  const main = card ? (card.threadId ?? (made?.artifactId === card.artifactId ? made.threadId : null)) : null;
  const threadId = asked ? (chat ?? main) : null;

  const engine = useSpectraRun({
    surface: "chat",
    threadId: threadId ?? undefined,
    currentView: "code",
    onDataChanged: () => spectraBus.emit("threads.changed", {}),
    onOpenArtifact: async (workId) => {
      await spectraBus.command("work.open", { workId, surface: "panel" });
    },
  });
  // What is said on the home begins a project, and goes there with it.
  const { empty } = making;
  const run = engine.run;
  const say = useCallback<SpectraRunEngine["run"]>(async (text, attachments, options) => {
    if (threadId || options?.threadId) return await run(text, attachments, options);
    const begun = await empty(text);
    if (!begun) return false;
    opened(begun);
    return await run(text, attachments, { ...options, threadId: begun.threadId });
  }, [empty, opened, run, threadId]);
  const title = card?.title ?? "Project";
  // Which chats are this project's: any other opens where chats open, not as one of its helpers.
  const helping = useQuery(api.helpers.helping, useAuthedArgs(main ? { threadId: main } : "skip"));
  const helped = useRef(new Set<string>());
  useEffect(() => void helping?.forEach((one) => helped.current.add(String(one.threadId))), [helping]);
  const router = useRouter();
  const openThread = useCallback((runId: string, id: string) => {
    const its = cards.find((one) => one.threadId === id);
    if (its || id === main) return open({ artifactId: its?.artifactId ?? card!.artifactId });
    if (asked && (id === chat || helped.current.has(id))) return goWithinCode(`${projectHref(card?.artifactId ?? asked)}&chat=${encodeURIComponent(id)}`);
    if (!spectraBus.command("run.openConversation", { runId, threadId: id })) router.push(threadHref(id));
  }, [asked, card, cards, chat, main, open, router]);
  useProvideIslandEngine(useMemo(() => ({
    engine: { ...engine, run: say },
    focus: threadId ? { threadId, title } : null,
    bindsThread: Boolean(threadId),
    startNewThread: home,
    openThread,
  }), [engine, home, openThread, say, threadId, title]));

  const { stop, activeRunId } = engine;
  useEffect(() => spectraBus.handle("run.stopRequested", async ({ runId }) => {
    if (runId && activeRunId && activeRunId !== runId) return;
    await stop(runId);
    return { status: "completed", message: "Stop requested. Committed work remains available." } satisfies SpectraCommandOutcome;
  }), [activeRunId, stop]);

  const act = (action: CardAction, one: CodeCard) => setActing({ action, card: one });
  const remove = async () => {
    const gone = acting!.card;
    setRemoving(true);
    try {
      if (gone.projectId) {
        const { left } = await askCode("remove-project", { projectId: gone.projectId });
        forgetPlace({ project: gone.projectId });
        if (left.length) toast.info("A separate copy stays on the computer", { description: `It holds work that isn’t anywhere else: ${left.join(", ")}`, duration: Infinity, closeButton: true });
      }
      await leaveLibrary(gone.artifactId);
      look();
      if (asked) home();
    } catch (error) {
      toast.error("It couldn’t be removed", { description: sentence(error) });
    }
    setRemoving(false);
    setActing(null);
  };

  const folder = () => {
    if (code.target) return setFolderOn(code.target);
    void making.folder().then((one) => one && opened(one));
  };
  const ways = (small?: boolean) => <NewProjectMenu small={small} making={making} here={code.here} on={code.target?.name} onOpened={opened} onFolder={folder} onGitHub={() => setChoosing(true)} />;
  const backedUp = acting?.action === "backup" ? projects.find((project) => project.id === acting.card.projectId) : undefined;
  return (
    <div className="code-page">
      <WithProjects
        cards={cards}
        asked={asked ? (card?.artifactId ?? asked) : null}
        onPage={threadId}
        menu={ways(true)}
        onHome={home}
        onOpen={open}
        onChat={(one, helper) => goWithinCode(`${projectHref(one.artifactId)}&chat=${encodeURIComponent(helper)}`)}
      >
      {!asked ? (
        <CodeHome code={code} onAct={act} menu={ways()} />
      ) : card ? (
        <ProjectPage
          key={card.artifactId}
          card={card}
          cards={cards}
          threadId={threadId}
          helper={Boolean(chat && chat !== main)}
          live={engine.liveExchange}
          onOpen={open}
          onHome={home}
          onMain={() => open(card)}
          menu={<OverflowMenu label={`More for ${card.title}`} size={32} items={cardMenu(card)} onSelect={(action) => act(action, card)} />}
        />
      ) : read ? (
        <div className="code-page-rest"><EmptyState icon="code" title="This project isn’t here any more" detail="It may be in the Library’s Trash." /></div>
      ) : <div className="code-page-rest"><LoadingRows count={3} label="Opening the project" /></div>}
      </WithProjects>

      {choosing ? <Repositories on={code.target} onClose={() => setChoosing(false)} onBrought={async (projectId) => opened(await making.chatOf(await making.item(projectId, code.target)))} /> : null}
      {folderOn ? <ChooseFolder computer={folderOn.id} name={folderOn.name} onClose={closeFolder} onChosen={async (projectId) => opened(await making.chatOf(await making.item(projectId, folderOn)))} /> : null}
      {backedUp ? <BackupDialog project={backedUp} onClose={() => setActing(null)} /> : null}
      {acting?.action === "attribution" ? <AttributionDialog card={acting.card} onClose={() => setActing(null)} /> : null}
      <ConfirmDialog
        open={acting?.action === "remove"}
        title={acting?.card.projectId ? `Remove ${acting.card.title} from Code?` : `Move ${acting?.card.title ?? "it"} to the Trash?`}
        detail={acting?.card.projectId ? "Its item goes to the Library’s Trash, with its chat. The folder and its files stay on the computer as they are." : "You can bring it back from the Library’s Trash."}
        confirmLabel={acting?.card.projectId ? "Remove" : "Move to the Trash"}
        destructive
        pending={removing}
        onCancel={() => setActing(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
