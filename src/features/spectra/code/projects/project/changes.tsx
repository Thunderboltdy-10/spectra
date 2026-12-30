"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EmptyState, LoadingRows, ProblemState } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { DiffView } from "../diff-view";
import { askGit, type GitHubPull } from "../git-client";
import { ConnectGitHub } from "../github/connect-github";
import { useGitHub } from "../github/use-github";
import { askWork, type CodeChangedFile, type CodeRepo, type CodeWhere } from "../protocol";
import { sentence, type CodeCard } from "../use-code";
import { Count } from "./count";
import { PublishDialog, PullDialog } from "./git-dialogs";

/** What a commit is called when the person gives it no name. */
export function plainMessage(files: readonly CodeChangedFile[]) {
  const name = (file: CodeChangedFile) => file.path.split("/").at(-1);
  if (!files.length) return "";
  const verb = files.every((file) => file.kind === "added") ? "Add" : files.every((file) => file.kind === "removed") ? "Remove" : "Change";
  return files.length === 1 ? `${verb} ${name(files[0]!)}` : files.length === 2 ? `${verb} ${name(files[0]!)} and ${name(files[1]!)}` : `${verb} ${name(files[0]!)} and ${files.length - 1} more`;
}

/** The next thing to do with GitHub, once everything is committed or not. */
export function nextOnGitHub({ repo, repository, pull }: { repo: CodeRepo; repository: string | null; pull: GitHubPull | null }): "publish" | "pull" | "push" | "open-pull" | null {
  if (!repo.begun) return null;
  if (!repository) return "publish";
  if (repo.behind && !repo.ahead) return "pull";
  // A branch GitHub hasn't seen counts nothing yet.
  if (repo.ahead === null || repo.ahead > 0) return "push";
  return !pull && repo.branch !== "main" && repo.branch !== "master" ? "open-pull" : null;
}

/** The last answer for each project or copy: shown at once when Changes is opened again, and read anew behind it. */
const known = new Map<string, readonly CodeChangedFile[] | null>();

/** What is different since the last commit, and the way on from there: commit, GitHub, a pull request. */
export function Changes({ card, repo, version, onRepo, onOpen }: { card: CodeCard; repo: CodeRepo | null; version: string; onRepo: () => void; onOpen: (path: string) => void }) {
  const { projectId, copyId } = card;
  const at = copyId ?? projectId!;
  const [read, setRead] = useState<{ at: string; files: readonly CodeChangedFile[] | null } | null>(null);
  const files = read?.at === at ? read.files : known.get(at);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [patches, setPatches] = useState<Record<string, { diff?: string; trouble?: string }>>({});
  const [again, setAgain] = useState(0);
  const asked = useRef(0);

  const patch = useCallback(async (path: string) => {
    const turn = asked.current;
    const place: CodeWhere = { projectId: projectId!, ...(copyId ? { copyId } : {}) };
    const got = await askWork("patch", { place, path }).then(({ diff }) => ({ diff }), (error: unknown) => ({ trouble: sentence(error) }));
    if (turn === asked.current) setPatches((now) => ({ ...now, [path]: got }));
  }, [projectId, copyId]);

  const opened = useRef<string | null>(null);
  opened.current = open;
  useEffect(() => {
    const turn = ++asked.current;
    askWork("changes", { place: { projectId: projectId!, ...(copyId ? { copyId } : {}) } }).then(
      (got) => {
        if (turn !== asked.current) return;
        known.set(at, got.files);
        setRead({ at, files: got.files });
        setTrouble(null);
        // The one being read stays in view until its new words are here.
        setPatches((now) => (opened.current && now[opened.current] ? { [opened.current]: now[opened.current]! } : {}));
        if (opened.current) void patch(opened.current);
      },
      (error: unknown) => turn === asked.current && setTrouble(sentence(error)),
    );
  }, [at, projectId, copyId, version, again, patch, repo?.changed, repo?.branch]);
  const reread = () => {
    setAgain((times) => times + 1);
    onRepo();
  };

  return (
    <div className="code-changes">
      <div className="code-changes-list">
        {trouble ? <ProblemState compact title="The changes can’t be read" detail={trouble} />
          : files === undefined ? <LoadingRows count={3} label="Reading the changes" />
          : files === null ? <EmptyState compact icon="compare" title="No comparison here" detail="This folder isn’t in git. Say in the chat that you want it to be." />
          : files.length === 0 ? <EmptyState compact icon="compare" title="Everything is committed" detail="What changes from here on shows up in this list." />
          : files.map((file) => {
              const name = file.path.split("/").at(-1);
              const folder = file.path.slice(0, -(name?.length ?? 0) - 1);
              const shown = open === file.path;
              const got = patches[file.path];
              return (
                <div key={file.path} className="code-changed">
                  <button
                    type="button"
                    className="code-changed-line"
                    aria-expanded={shown}
                    title={file.path}
                    onClick={() => {
                      setOpen(shown ? null : file.path);
                      if (!shown && !got) void patch(file.path);
                    }}
                  >
                    <Icon name="chevronRight" size={14} className={cn("code-step-chevron", shown && "rotate-90")} />
                    <span className={cn("shrink-0 text-[var(--text-primary)]", file.kind === "removed" && "line-through")}>{name}</span>
                    <span className="min-w-0 flex-1 truncate text-[var(--text-tertiary)]">{folder}</span>
                    {file.kind === "added" ? <span className="shrink-0 text-[var(--text-tertiary)]">new</span> : null}
                    <Count added={file.added} removed={file.removed} />
                  </button>
                  {shown && file.kind !== "removed" ? <Button variant="ghost" size="sm" className="code-open-file" onClick={() => onOpen(file.path)}>Open the file</Button> : null}
                  {shown && got ? (
                    got.trouble ? <p className="code-note">{got.trouble}</p>
                      : got.diff ? <DiffView diff={got.diff} label={file.path} />
                      : <p className="code-note">{file.added === null ? "This file isn’t text." : "It has no lines to show."}</p>
                  ) : null}
                </div>
              );
            })}
      </div>
      {files && repo?.git ? <Onward card={card} repo={repo} files={files} onDone={reread} /> : null}
    </div>
  );
}

function Onward({ card, repo, files, onDone }: { card: CodeCard; repo: CodeRepo; files: readonly CodeChangedFile[]; onDone: () => void }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<null | "connect" | "publish" | "open-pull">(null);
  const github = useGitHub();
  const [pull, setPull] = useState<GitHubPull | null>(null);
  const repository = card.repository?.name ?? repo.remote;
  const { artifactId, copyId } = card;
  const connected = Boolean(github.account);
  useEffect(() => {
    if (!connected || !repository) return setPull(null);
    let live = true;
    askGit("state", artifactId, {}).then((state) => live && setPull(state.pull), () => undefined);
    return () => void (live = false);
  }, [artifactId, connected, repository, repo.branch, repo.ahead]);
  if (copyId) return <p className="code-onward-note">This is the separate copy. Bring it into the project, then commit it there.</p>;

  const attempt = async (what: string, failed: string, act: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await act();
      onDone();
    } catch (error) {
      toast.error(failed, { description: sentence(error) });
    }
    setBusy(null);
  };
  const commit = (event: FormEvent) => {
    event.preventDefault();
    void attempt("commit", "It wasn’t committed", async () => {
      // Another device isn't told of files with passwords, so it commits what it lists and no more.
      await askGit("commit", artifactId, { message: message.trim() || plainMessage(files), ...(card.computer ? { paths: files.map((file) => file.path) } : {}) }, card.computer?.id);
      setMessage("");
    });
  };
  const next = nextOnGitHub({ repo, repository, pull });
  const go = () => {
    if (!connected) return setAsking("connect");
    if (next === "publish" || next === "open-pull") return setAsking(next);
    if (next === "push") return void attempt("push", "It wasn’t pushed", async () => setPull((await askGit("push", artifactId, {}, card.computer?.id)).pull));
    if (next === "pull") return void attempt("pull", "It wasn’t updated", () => askGit("pull", artifactId, {}, card.computer?.id));
  };
  const commits = (count: number) => `${count} ${count === 1 ? "commit" : "commits"}`;
  const words = !next ? null
    : next === "publish" ? { about: "Only on this computer", button: "Put it on GitHub" }
    : next === "pull" ? { about: `${commits(repo.behind!)} on GitHub that aren’t here`, button: "Bring them in" }
    : next === "push" ? { about: repo.ahead ? `${commits(repo.ahead)} not on GitHub yet` : "This branch isn’t on GitHub yet", button: "Push" }
    : { about: "The branch is on GitHub", button: "Open a pull request" };
  return (
    <div className="code-onward">
      {pull ? (
        <a className="code-pull" href={pull.url} target="_blank" rel="noreferrer">
          <Icon name="github" size={16} />
          <span className="min-w-0 flex-1 truncate">{pull.title}</span>
          <small data-failed={pull.checks.failed ? "" : undefined}>{pull.checks.failed ? `${pull.checks.failed} ${pull.checks.failed === 1 ? "check" : "checks"} failed` : pull.checks.waiting ? "Checks are running" : pull.checks.passed ? "Checks passed" : `Pull request ${pull.number}`}</small>
        </a>
      ) : null}
      {files.length ? (
        <form onSubmit={commit}>
          <textarea
            aria-label="What changed"
            rows={1}
            value={message}
            maxLength={2000}
            placeholder={plainMessage(files)}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && commit(event)}
          />
          <Button type="submit" variant="primary" disabled={busy !== null}>{busy === "commit" ? "Committing" : "Commit"}</Button>
        </form>
      ) : null}
      {words ? (
        <div className="code-onward-next">
          <span>{words.about}</span>
          <Button size="sm" variant={files.length ? "ghost" : "primary"} disabled={busy !== null} onClick={go}>{busy && busy !== "commit" ? "One moment" : words.button}</Button>
        </div>
      ) : null}
      {asking === "connect" ? <ConnectGitHub onClose={(done) => setAsking(done && next && next !== "push" && next !== "pull" ? next : null)} /> : null}
      {asking === "publish" ? <PublishDialog card={card} onClose={() => setAsking(null)} onDone={onDone} /> : null}
      {asking === "open-pull" ? <PullDialog card={card} title={repo.branch ?? ""} onClose={() => setAsking(null)} onDone={(made) => { setPull(made); onDone(); }} /> : null}
    </div>
  );
}
