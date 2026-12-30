"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState, LoadingRows, ProblemState } from "@/components/ui/page-state";
import { askCode } from "../protocol";
import { sentence } from "../words";
import { NotLetIn } from "./letting-in";

/** Chooses a folder on another computer of the person's, a step at a time from their home folder on. */
export function ChooseFolder({ computer, name, onClose, onChosen }: { computer: string; name: string; onClose: () => void; /** Its project's id. */ onChosen: (projectId: string) => Promise<void> }) {
  const [at, setAt] = useState("");
  const [seen, setSeen] = useState<{ at: string; folders: string[]; fits: boolean } | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    askCode("folders", { at }, { computer }).then(
      (got) => {
        if (!live) return;
        setSeen({ at, ...got });
        setTrouble(null);
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof NotLetIn) return onClose();
        setTrouble(sentence(error));
      },
    );
    return () => void (live = false);
  }, [at, computer, again, onClose]);
  const read = seen?.at === at ? seen : null;
  const here = at.split("/").at(-1) || name;
  const choose = async () => {
    setBusy(true);
    try {
      const { project } = await askCode("add-folder", { at }, { computer });
      await onChosen(project.id);
      onClose();
    } catch (error) {
      setTrouble(sentence(error));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>A folder on {name}</DialogTitle>
          <DialogDescription>Codex and Claude will read it, and change it when you let them. Settings and hooks in it also run, so choose only a project you trust.</DialogDescription>
        </DialogHeader>
        <div className="code-choose-at">
          {at ? <IconButton icon="arrowLeft" size="compact" label="Up one folder" onClick={() => setAt(at.split("/").slice(0, -1).join("/"))} /> : null}
          <b title={at || name}>{here}</b>
        </div>
        <div className="code-choose-list spectra-thin-scrollbar">
          {trouble ? <ProblemState compact title="That folder can’t be read" detail={trouble} action={<Button size="sm" onClick={() => setAgain((times) => times + 1)}>Try again</Button>} />
            : !read ? <LoadingRows count={4} label="Reading the folders" />
            : !read.folders.length ? <EmptyState compact icon="folder" title="No folders in here" />
            : <ul>{read.folders.map((folder) => <li key={folder}><button type="button" onClick={() => setAt(at ? `${at}/${folder}` : folder)}><Icon name="folder" size={16} /><span>{folder}</span><Icon name="chevronRight" size={14} /></button></li>)}</ul>}
        </div>
        <DialogFooter>
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !read?.fits} onClick={() => void choose()}>{busy ? "Adding it" : read?.fits ? `Use ${here}` : "Use this folder"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
