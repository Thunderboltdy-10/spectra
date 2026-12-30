"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, LoadingRows, ProblemState } from "@/components/ui/page-state";
import { SearchField } from "@/components/ui/search-field";
import { formatRelativeTime } from "../../../components/spectra-view-model";
import { bringRepository, findRepositories, type GitHubRepo } from "../git-client";
import { sentence } from "../use-code";
import { ConnectGitHub } from "./connect-github";
import { CHOOSE_REPOSITORIES, useGitHub } from "./use-github";

/** Chooses one of the person's repositories and brings it to this computer. */
export function Repositories({ on, onClose, onBrought }: { /** Another computer it goes to. */ on?: { id: string; name: string } | null; onClose: () => void; onBrought: (projectId: string) => Promise<void> }) {
  const { account } = useGitHub();
  if (account === null) return <ConnectGitHub onClose={(done) => !done && onClose()} />;
  return <Choose key={account?.login} on={on ?? null} onClose={onClose} onBrought={onBrought} />;
}

function Choose({ on, onClose, onBrought }: { on: { id: string; name: string } | null; onClose: () => void; onBrought: (projectId: string) => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<readonly GitHubRepo[] | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [bringing, setBringing] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    const timer = setTimeout(() => {
      findRepositories(query.trim(), request.signal).then(
        ({ repositories }) => {
          setFound(repositories);
          setTrouble(null);
        },
        (error: unknown) => request.signal.aborted || setTrouble(sentence(error)),
      );
    }, query ? 200 : 0);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [query, again]);
  // Repositories chosen at GitHub meanwhile are here when the person comes back.
  useEffect(() => {
    const back = () => setAgain((times) => times + 1);
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);
  const bring = async (repository: string) => {
    setBringing(repository);
    setTrouble(null);
    try {
      await onBrought((await bringRepository(repository, on?.id)).projectId);
      onClose();
    } catch (error) {
      setTrouble(sentence(error));
      setBringing(null);
    }
  };
  const choose = <Button asChild size="sm" variant="ghost"><a href={CHOOSE_REPOSITORIES} target="_blank" rel="noreferrer">Choose which repositories</a></Button>;
  return (
    <Dialog open onOpenChange={(open) => !open && !bringing && onClose()}>
      <DialogContent className="max-w-[520px]" data-autocorrect="off">
        <DialogHeader>
          <DialogTitle>From GitHub</DialogTitle>
          <DialogDescription>It comes to {on?.name ?? "this computer"}, in your folder Spectra, Code.</DialogDescription>
        </DialogHeader>
        <SearchField value={query} onChange={setQuery} label="Find a repository" />
        {trouble ? <ProblemState compact title="That didn’t work" detail={trouble} /> : null}
        <div className="code-repositories">
          {!found ? trouble ? null : <LoadingRows count={4} label="Reading your repositories" />
            : !found.length ? <EmptyState compact icon="github" title={query ? `Nothing is called “${query}”` : "No repositories chosen yet"} detail="Spectra sees only the ones you choose at GitHub." />
            : (
              <ul>
                {found.map((one) => (
                  <li key={one.name}>
                    <button type="button" disabled={bringing !== null} onClick={() => void bring(one.name)}>
                      <span className="min-w-0 flex-1">
                        <b>{one.name}</b>
                        {one.description ? <small>{one.description}</small> : null}
                      </span>
                      {one.private ? <Icon name="locked" size={14} label="Private" /> : null}
                      <small>{bringing === one.name ? "Bringing it here" : formatRelativeTime(one.updatedAt)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </div>
        <div>{choose}</div>
      </DialogContent>
    </Dialog>
  );
}
