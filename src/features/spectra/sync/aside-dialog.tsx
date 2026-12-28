"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadingRows } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import { asideTotal, asideWords } from "@/lib/connectors/bulk-folders";
import { retryBridgeFolder } from "../bridge/client";

/*
 * Which folders of source material a synced folder should bring in too
 * (convex/asideFolders.ts). Asked from Needs you, and open to change later
 * from the folder's own source.
 */

type Subject = { needsYouId: Id<"needsYou"> } | { mountId: string };

export function AsideDialog({ subject, onClose }: { subject: Subject | null; onClose: () => void }) {
  return (
    <Dialog open={subject !== null} onOpenChange={(open) => !open && onClose()}>
      {subject ? <AsideChoice key={JSON.stringify(subject)} subject={subject} onClose={onClose} /> : null}
    </Dialog>
  );
}

function AsideChoice({ subject, onClose }: { subject: Subject; onClose: () => void }) {
  const live = useQuery(api.asideFolders.list, subject);
  const answer = useMutation(api.asideFolders.answer);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Answered elsewhere, or nothing is set aside any more: there is no question left.
  useEffect(() => {
    if (live === null) onClose();
  }, [live, onClose]);
  const folders = live?.folders ?? [];
  const all = folders.length > 0 && chosen.size === folders.length;
  const toggle = (id: string) =>
    setChosen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const send = async (bringIn: string[]) => {
    if (!live) return;
    setBusy(true);
    try {
      const done = await answer({ mountId: live.mountId, bringIn });
      // On this computer it starts at once; elsewhere the computer hears it from Spectra.
      if (done.rescan) void retryBridgeFolder(done.rescan).catch(() => undefined);
      toast.success(done.folders ? `Bringing in ${done.files} ${done.files === 1 ? "file" : "files"}.` : "They stay where they are.");
      onClose();
    } catch {
      toast.error("That wasn't saved. Try again.");
      setBusy(false);
    }
  };
  return (
    <DialogContent className="max-w-lg">
      <DialogHeader>
        <DialogTitle>Which of these should come in too?</DialogTitle>
        <DialogDescription>
          {live ? `Your documents in “${live.title}” are already in. These folders look like source material, so they stayed out.` : "Looking at what stayed out."}
        </DialogDescription>
      </DialogHeader>
      {live ? (
        <div className="aside-folders">
          <label className="aside-folder aside-folder-all">
            <input type="checkbox" checked={all} onChange={() => setChosen(all ? new Set() : new Set(folders.map((folder) => folder.id)))} />
            <span className="min-w-0 flex-1">All of them</span>
            <span className="aside-folder-count">{asideTotal(folders)}</span>
          </label>
          <ul>
            {folders.map((folder) => {
              const parts = (folder.path || live.title).split("/");
              return (
                <li key={folder.id}>
                  <label className="aside-folder">
                    <input type="checkbox" checked={chosen.has(folder.id)} onChange={() => toggle(folder.id)} />
                    <span className="min-w-0 flex-1" title={folder.path || undefined}>
                      <span className="block truncate">{parts.at(-1)}</span>
                      {parts.length > 1 ? <span className="aside-folder-path">{parts.slice(0, -1).join(" › ")}</span> : null}
                    </span>
                    <span className="aside-folder-count">{asideWords(folder)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <LoadingRows count={4} label="Looking at what stayed out" />
      )}
      <DialogFooter>
        <Button variant="ghost" disabled={busy || !live} onClick={() => void send([])}>
          Leave them out
        </Button>
        <Button disabled={busy || !chosen.size} onClick={() => void send([...chosen])}>
          Bring in {chosen.size || ""}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
