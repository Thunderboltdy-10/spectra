"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { EmptyState, LoadingRows, ProblemState } from "@/components/ui/page-state";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { toast } from "@/components/ui/toast";
import { bridgeUnavailableReason, useBridgeAvailability } from "../../bridge/availability";
import { BRIDGE_OUTDATED, DEVICES_HREF } from "../../bridge/client";
import { ProviderSetupButton, setupActionFor } from "../../ai/provider-setup";
import { providerProblem, useAgentRuntime } from "../../ai/use-agent-runtime";
import { useFollowLatest } from "../../components/use-follow-latest";
import { Changes } from "./changes";
import { AGENT_NAMES, FIRST_CHOICES, keepChoices, readChoices, settingsOf, type CodeChoices } from "./choices";
import { CodeComposer } from "./code-composer";
import { askCode, type CodeAgent, type CodeLook, type CodeProject, type CodeSettings, type CodeThread } from "./protocol";
import { codeStore, EMPTY_VIEW, type OpenThread } from "./store";
import { ThreadList } from "./thread-list";
import { Timeline } from "./timeline";
import { forgetPlace } from "./place";
import { useBackups } from "./backup";
import { BackupDialog } from "./backup-dialog";
import { useLeaveLibrary, useProjectsInLibrary, useSmallProjects } from "./in-library";
import { SmallProject } from "./small-project";
import { StartCodeArtifact } from "./start-code-artifact";
import { usePlace, Workbench, WorkbenchButtons } from "./workbench";

const sentence = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong on this computer.");

/** Codex or Claude isn't ready here: what is missing, and the way to put it right. */
function AgentProblem({ agent }: { agent: CodeAgent }) {
  const { status } = useAgentRuntime();
  const state = status?.[agent]?.state;
  if (!state || !setupActionFor(state)) return null;
  return (
    <div className="code-problem" role="status">
      <span>{providerProblem(agent, state)}</span>
      <ProviderSetupButton provider={agent} state={state} />
    </div>
  );
}

function ThreadView({ thread, project, open, onList }: { thread: CodeThread; project: CodeProject | undefined; open: OpenThread | null; onList: () => void }) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const { place, view } = usePlace(thread.place === "copy" ? { thread: thread.id } : { project: thread.projectId });
  const { status } = useAgentRuntime();
  const { following, goToEnd } = useFollowLatest(scroll, content, { resetKey: thread.id, paused: false });
  const working = thread.status !== "idle";
  const act = (what: Promise<unknown>, failed: string) => what.then(() => true, (error: unknown) => {
    toast.error(failed, { description: sentence(error) });
    return false;
  });
  // The changes are read again when a turn ends, and after each file it changed.
  const lastEdit = open?.items.findLast((item) => item.kind === "step" && item.state !== "running" && (item.tool === "edit" || item.tool === "command"))?.id ?? "";
  const changes = <Changes key={thread.id} threadId={thread.id} version={`${lastEdit}:${working ? "" : thread.updatedAt}`} onOpen={place.open} />;
  return (
    <Workbench place={place} view={view} changes={changes}>
      <section className="code-main" aria-label={thread.title}>
        <header className="code-head">
          <IconButton icon="arrowLeft" label="All threads" onClick={onList} className="code-back" />
          <div className="min-w-0 flex-1">
            <h2 data-panel-title className="truncate text-title font-semibold leading-tight">{thread.title}</h2>
            <p className="truncate text-caption text-[var(--text-tertiary)]">{project?.name}{thread.branch ? ` · ${thread.branch}` : ""}</p>
          </div>
          <WorkbenchButtons place={place} view={view} changes />
        </header>
        <div ref={scroll} className="code-scroll">
          <div ref={content} className="code-column">
            {open ? <Timeline items={open.items} more={open.more} onEarlier={codeStore.earlier} agent={thread.agent} threadId={thread.id} onOpen={place.open} /> : <LoadingRows count={3} label="Opening the thread" />}
            {thread.status === "working" ? <p className="code-working" role="status">{AGENT_NAMES[thread.agent]} is working</p> : null}
          </div>
        </div>
        <div className="code-dock">
          {following ? null : <Button variant="ghost" className="code-to-end" onClick={goToEnd}>Go to the end</Button>}
          <AgentProblem agent={thread.agent} />
          <CodeComposer
            agent={thread.agent}
            settings={{ model: thread.model, effort: thread.effort, mode: thread.mode }}
            status={status}
            working={working}
            placeholder={working ? "Add something while it works" : "Ask for the next change"}
            focusKey={thread.id}
            onSettings={(settings) => void act(askCode("set", { threadId: thread.id, set: { settings } }), "That couldn’t be changed")}
            onSend={(text) => {
              goToEnd();
              return act(askCode("send", { threadId: thread.id, text }), "Your message didn’t arrive");
            }}
            onStop={() => void act(askCode("stop", { threadId: thread.id }), "It couldn’t be stopped")}
          />
        </div>
      </section>
    </Workbench>
  );
}

function NewThread({ project, onList, onMade }: { project: CodeProject; onList: () => void; onMade: (thread: CodeThread) => void }) {
  const [choices, setChoices] = useState<CodeChoices>(FIRST_CHOICES);
  useEffect(() => setChoices(readChoices()), []);
  const [look, setLook] = useState<CodeLook | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const { status } = useAgentRuntime();
  useEffect(() => {
    let live = true;
    askCode("look", { projectId: project.id }).then((got) => live && setLook(got), (error: unknown) => live && setTrouble(sentence(error)));
    return () => void (live = false);
  }, [project.id]);
  const choose = (next: CodeChoices) => {
    setChoices(next);
    keepChoices(next);
  };
  const setSettings = ({ model, effort, mode }: CodeSettings) => choose({ ...choices, mode, by: { ...choices.by, [choices.agent]: { model, effort } } });
  const { place, view } = usePlace({ project: project.id });
  return (
    <Workbench place={place} view={view}>
    <section className="code-main" aria-label={`New thread in ${project.name}`}>
      <header className="code-head">
        <IconButton icon="arrowLeft" label="All threads" onClick={onList} className="code-back" />
        <span className="flex-1" />
        <WorkbenchButtons place={place} view={view} changes={false} />
      </header>
      <div className="code-new">
        <h2 className="page-greeting page-greeting--place">What should change in {project.name}?</h2>
        <p className="code-new-path">{project.path}{look?.branch ? ` · ${look.branch}` : ""}</p>
        {trouble ? <p className="code-note" data-failed="">{trouble}</p> : null}
        <AgentProblem agent={choices.agent} />
        <CodeComposer
          agent={choices.agent}
          settings={settingsOf(choices)}
          status={status}
          working={false}
          placeholder="Describe the change"
          focusKey={project.id}
          place={look?.copies ? choices.place : undefined}
          onAgent={(agent) => choose({ ...choices, agent })}
          onSettings={setSettings}
          onPlace={(place) => choose({ ...choices, place })}
          onSend={async (text) => {
            try {
              const { thread } = await askCode("create", { thread: { projectId: project.id, agent: choices.agent, ...settingsOf(choices), place: look?.copies ? choices.place : "folder", text } });
              onMade(thread);
              return true;
            } catch (error) {
              toast.error("The thread couldn’t start", { description: sentence(error) });
              return false;
            }
          }}
          onStop={() => undefined}
        />
        <p className="code-new-note">{project.backup ? "Your files are on this computer, with a backup in your account." : "Your files stay on this computer."} {AGENT_NAMES[choices.agent]} works here with your own account and sends {choices.agent === "codex" ? "OpenAI" : "Anthropic"} what it needs to read.</p>
      </div>
    </section>
    </Workbench>
  );
}

function RenameDialog({ thread, onClose }: { thread: CodeThread; onClose: () => void }) {
  const [title, setTitle] = useState(thread.title);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-[380px]" data-autocorrect="off">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void askCode("set", { threadId: thread.id, set: { title } }).catch((error: unknown) => toast.error("It couldn’t be renamed", { description: sentence(error) }));
            onClose();
          }}
        >
          <DialogHeader><DialogTitle>Rename the thread</DialogTitle><DialogDescription className="sr-only">Its new name</DialogDescription></DialogHeader>
          <Input aria-label="Name" autoFocus value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} />
          <DialogFooter><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!title.trim()}>Rename</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Asked = { what: "rename"; thread: CodeThread } | { what: "delete"; thread: CodeThread } | { what: "remove" | "backup"; project: CodeProject };

export function CodePage() {
  const router = useRouter();
  const params = useSearchParams();
  const threadId = params.get("thread");
  const artifactId = params.get("artifact");
  const availability = useBridgeAvailability();
  const view = useSyncExternalStore(codeStore.subscribe, codeStore.now, () => EMPTY_VIEW);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  // Knocks only where the desktop app is known to be: the page waits for it, it doesn't look for it.
  const here = availability === "ready";
  useEffect(() => (here ? codeStore.follow() : undefined), [here]);
  useEffect(() => codeStore.watch(threadId), [threadId]);

  useProjectsInLibrary(view.phase === "ready" ? view.projects : EMPTY_VIEW.projects);
  useBackups(view.phase === "ready" ? view.projects : EMPTY_VIEW.projects);
  const leaveLibrary = useLeaveLibrary();
  const { small, look } = useSmallProjects(view.projects, artifactId);

  const go = useCallback((to: string) => router.push(to, { scroll: false }), [router]);
  const add = async () => {
    setAdding(true);
    try {
      const { project } = await askCode("add-project", {});
      if (project) go(`/code?project=${project.id}`);
    } catch (error) {
      toast.error("That folder couldn’t be added", { description: sentence(error) });
    }
    setAdding(false);
  };

  const devices = <Button asChild variant="primary"><Link href={DEVICES_HREF}>Go to Computers</Link></Button>;
  const reason = bridgeUnavailableReason(availability);
  // The small ones run in the browser: they are here with or without the desktop app.
  const list = (
    <div className="code-list-shell">
      <ThreadList
        projects={view.phase === "ready" ? view.projects : EMPTY_VIEW.projects}
        threads={view.threads}
        threadId={threadId}
        projectId={artifactId ? null : (view.threads.find((row) => row.id === threadId)?.projectId ?? params.get("project"))}
        small={small}
        artifactId={artifactId}
        onAdd={reason ? undefined : () => void add()}
        onNew={(row) => go(`/code?project=${row.id}`)}
        onRename={(row) => setAsked({ what: "rename", thread: row })}
        onDelete={(row) => setAsked({ what: "delete", thread: row })}
        onRemove={(row) => setAsked({ what: "remove", project: row })}
        onBackup={(row) => setAsked({ what: "backup", project: row })}
      />
      <PanelResizer target={frame} variable="--code-list-width" storageKey="spectra:code:list" min={200} max={420} initial={272} label="Resize the threads" />
    </div>
  );
  if (artifactId)
    return (
      <div ref={frame} className="code-page" data-autocorrect="off" data-open="">
        {list}
        <SmallProject key={artifactId} artifactId={artifactId} onClose={() => go("/code")} />
      </div>
    );
  if (reason && small.length)
    return (
      <div ref={frame} className="code-page">
        {list}
        <div className="code-main code-main--rest"><EmptyState icon="code" title="Folders open on your own computer" detail={reason} action={<div className="grid justify-items-center gap-3">{devices}<StartCodeArtifact /></div>} /></div>
      </div>
    );
  if (reason) return <div className="code-page code-page--empty"><EmptyState icon="code" title="Code works on your own computer" detail={reason} action={<div className="grid justify-items-center gap-3">{devices}<StartCodeArtifact /></div>} /></div>;
  if (view.phase === "outdated") return <div className="code-page code-page--empty"><ProblemState title="Spectra for desktop needs an update" detail={BRIDGE_OUTDATED} action={devices} /></div>;
  if (view.phase === "away") return <div className="code-page code-page--empty"><ProblemState title="Spectra for desktop isn’t answering" detail="Your threads are on this computer and come back with it." action={<Button onClick={codeStore.retry}>Try again</Button>} /></div>;
  if (view.phase === "starting") return <div className="code-page"><div className="code-list"><LoadingRows count={5} label="Opening Code" /></div></div>;
  if (!view.projects.length && !small.length)
    return (
      <div className="code-page code-page--empty">
        <EmptyState
          icon="code"
          title="Work on code with Codex or Claude"
          detail="Choose a folder on this computer. They work in it with your own account, and ask before they change anything."
          action={<Button variant="primary" disabled={adding} onClick={() => void add()}>{adding ? "Choose it in the window that opened" : "Choose a folder"}</Button>}
        />
      </div>
    );

  const thread = threadId ? view.threads.find((row) => row.id === threadId) : undefined;
  const project = view.projects.find((row) => row.id === (thread?.projectId ?? params.get("project")));
  const backingUp = asked?.what === "backup" ? view.projects.find((row) => row.id === asked.project.id) : undefined;
  const remove = async () => {
    if (!asked || asked.what === "rename" || asked.what === "backup") return;
    setBusy(true);
    try {
      const { left } = asked.what === "delete" ? await askCode("delete", { threadId: asked.thread.id }) : await askCode("remove-project", { projectId: asked.project.id });
      if (asked.what === "remove") {
        await leaveLibrary(asked.project).catch(() => toast.info(`${asked.project.name} is still in your Library`, { description: "It couldn’t be moved to the Trash. Delete it there." }));
        look();
      }
      forgetPlace(asked.what === "delete" ? { thread: asked.thread.id } : { project: asked.project.id });
      const kept = Array.isArray(left) ? left : left ? [left] : [];
      if (kept.length) toast.info("A separate copy stays on this computer", { description: `It holds work that isn’t anywhere else: ${kept.join(", ")}`, duration: Infinity, closeButton: true });
      go("/code");
    } catch (error) {
      toast.error("It couldn’t be removed", { description: sentence(error) });
    }
    setBusy(false);
    setAsked(null);
  };

  // Names, commands and other languages go to the agent as typed: nothing corrects them on the way.
  return (
    <div ref={frame} className="code-page" data-autocorrect="off" data-open={thread || project ? "" : undefined}>
      {list}
      {thread ? <ThreadView key={thread.id} thread={thread} project={project} open={view.open?.id === thread.id ? view.open : null} onList={() => go("/code")} />
        : threadId ? <div className="code-main"><EmptyState icon="code" title={view.missing ? "This thread isn’t on this computer" : "Opening the thread"} detail={view.missing ? "Threads stay on the computer they were made on." : undefined} /></div>
        : project ? <NewThread key={project.id} project={project} onList={() => go("/code")} onMade={(made) => go(`/code?thread=${made.id}`)} />
        : params.get("project") ? <div className="code-main code-main--rest"><EmptyState icon="computer" title="This project isn’t on this computer" detail="Its files are in a folder on another one. Open the Code page there." /></div>
        : !view.projects.length ? <div className="code-main code-main--rest"><EmptyState icon="code" title="Work on code with Codex or Claude" detail="Choose a folder on this computer, or open a small project from the list." action={<Button variant="primary" disabled={adding} onClick={() => void add()}>{adding ? "Choose it in the window that opened" : "Choose a folder"}</Button>} /></div>
        : <div className="code-main code-main--rest"><EmptyState icon="code" title="Open a thread, or start one" detail="Press the plus beside a project." /></div>}
      {asked?.what === "rename" ? <RenameDialog thread={asked.thread} onClose={() => setAsked(null)} /> : null}
      {backingUp ? <BackupDialog project={backingUp} onClose={() => setAsked(null)} /> : null}
      <ConfirmDialog
        open={asked?.what === "delete" || asked?.what === "remove"}
        title={asked?.what === "remove" ? `Remove ${asked.project.name} from Code?` : "Delete this thread?"}
        detail={asked?.what === "remove" ? "Its threads are deleted from this computer, and its item in your Library goes to the Trash. The folder and its files stay as they are." : "The conversation is deleted from this computer. Files it changed stay as they are."}
        confirmLabel={asked?.what === "remove" ? "Remove" : "Delete"}
        destructive
        pending={busy}
        onCancel={() => setAsked(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
