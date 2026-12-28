"use client";

import { useMutation } from "convex/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { formatRelativeTime } from "../../components/spectra-view-model";
import { useBackUp } from "./backup";
import { askCode, type CodeProject } from "./protocol";

const why = (error: unknown) => (error instanceof Error ? error.message : undefined);

/** Where a project is kept: on this computer, or also as a backup in the person's account. */
export function BackupDialog({ project, onClose }: { project: CodeProject; onClose: () => void }) {
  const forget = useMutation(api.codeBackups.forget);
  const backUp = useBackUp();
  const [busy, setBusy] = useState(false);
  const { backup } = project;

  const run = async (of: CodeProject) => {
    setBusy(true);
    try {
      if ((await backUp(of)) === "same") toast.info("Nothing has changed since the last backup");
    } catch (error) {
      toast.error("The backup didn’t finish", { description: why(error) });
    }
    setBusy(false);
  };
  const choose = async (on: boolean) => {
    setBusy(true);
    try {
      // Off: what was sent goes first, so that turning it off never leaves a copy behind.
      if (!on) await forget({ artifactId: project.library as Id<"spectraArtifacts"> });
      const changed = await askCode("keep-backup", { projectId: project.id, on });
      if (on) await run(changed.project);
    } catch (error) {
      toast.error("That couldn’t be changed", { description: why(error) });
    }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Where {project.name} is kept</DialogTitle>
          <DialogDescription>On this computer. A backup also keeps a copy in your Spectra account, so that you can bring it to another computer.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-4 text-ui">
          <span id="code-backup">With a backup</span>
          <Switch aria-labelledby="code-backup" checked={Boolean(backup)} disabled={busy || !project.library} onCheckedChange={(on) => void choose(on)} />
        </div>
        <div className="grid gap-2 text-caption text-[var(--text-secondary)]">
          <p>Never in it: files with passwords such as .env, what git leaves out, installed modules, caches and builds. The history in git isn’t in it either.</p>
          {backup ? <p role="status">{busy ? "Backing up" : backup.at ? `${backup.files} ${backup.files === 1 ? "file" : "files"}, ${formatRelativeTime(backup.at)}. It is kept up to date while Code is open.` : "Nothing is backed up yet."}</p> : null}
          {backup?.large.length ? <p>Too large for it: {backup.large.slice(0, 5).join(", ")}{backup.large.length > 5 ? ` and ${backup.large.length - 5} more` : ""}</p> : null}
        </div>
        <DialogFooter>
          {backup ? <Button disabled={busy} onClick={() => void run(project)}>Back up now</Button> : null}
          <Button variant="primary" onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
