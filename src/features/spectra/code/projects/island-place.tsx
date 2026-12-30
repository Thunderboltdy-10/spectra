"use client";

import { useMutation } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { IslandMenuRow, MenuAction, MenuChoices, MenuLine } from "../../island/menu-rows";
import { ModeRow } from "./mode-row";
import { askWork, type CodeRepo } from "./protocol";
import { sentence, type CodeCard } from "./use-code";

/*
 * What a project adds to the menu on the island's icon: which project what is
 * said goes to, on which branch, whether it works in a separate copy, and how
 * freely. The field looks as it does in any chat.
 */

const SHOWN = 8;

export function useRepo(card: CodeCard | null, version: unknown) {
  const [repo, setRepo] = useState<CodeRepo | null>(null);
  const [again, setAgain] = useState(0);
  const projectId = card?.projectId ?? null;
  const copyId = card?.copyId ?? null;
  useEffect(() => {
    if (!projectId) return setRepo(null);
    let live = true;
    askWork("repo", { place: { projectId, ...(copyId ? { copyId } : {}) } }).then((got) => live && setRepo(got), () => live && setRepo(null));
    return () => void (live = false);
  }, [projectId, copyId, version, again]);
  // Changed in an editor or a terminal meanwhile: it is read again when the person comes back.
  useEffect(() => {
    if (!projectId) return;
    const back = () => document.visibilityState === "visible" && setAgain((times) => times + 1);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, [projectId]);
  return { repo, setRepo, look: useCallback(() => setAgain((times) => times + 1), []) };
}

export function ProjectPlace({ card, cards, repo, onRepo, onOpen, onHome }: { card: CodeCard; cards: readonly CodeCard[]; repo: CodeRepo | null; onRepo: (repo: CodeRepo) => void; onOpen: (card: CodeCard) => void; onHome: () => void }) {
  const set = useMutation(api.codeProjects.set);
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const artifactId = card.artifactId as Id<"spectraArtifacts">;
  const attempt = async (failed: string, act: () => Promise<unknown>) => {
    setBusy(true);
    await act().catch((error: unknown) => toast.error(failed, { description: sentence(error) }));
    setBusy(false);
  };
  const go = (name: string, fresh: boolean) => attempt("The branch didn’t change", async () => onRepo(await askWork("branch", { place: { projectId: card.projectId! }, name, new: fresh })));
  const separate = () => attempt("The copy couldn’t be made", async () => {
    const copyId = `main-${crypto.randomUUID().slice(0, 8)}`;
    await askWork("copy", { projectId: card.projectId!, copyId });
    await set({ artifactId, copyId });
  });
  const bringIn = () => attempt("The copy couldn’t be brought in", async () => {
    const { files, both } = await askWork("bring-in", { projectId: card.projectId!, copyId: card.copyId! });
    await set({ artifactId, copyId: null });
    if (both.length) toast.info("Some files changed in both places", { description: `Both versions are marked in ${both.slice(0, 3).join(", ")}${both.length > 3 ? ` and ${both.length - 3} more` : ""}. Ask in the chat to put them together.`, duration: Infinity, closeButton: true });
    else toast.success(files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} brought into the project` : "Nothing had changed in the copy");
  });
  const others = cards.filter((one) => one.artifactId !== card.artifactId).slice(0, SHOWN);
  return (
    <>
      <IslandMenuRow order={1} name="Project" value={card.title} panel={(done) => (
        <>
          <MenuChoices label="Project" value={card.artifactId} options={[card, ...others].map((one) => ({ value: one.artifactId, label: one.title }))} onChoose={(id) => {
            done();
            const one = others.find((other) => other.artifactId === id);
            if (one) onOpen(one);
          }} />
          <MenuLine />
          <MenuAction label="Start another project" onPress={() => { done(); onHome(); }} />
        </>
      )} />
      {repo?.git && !card.copyId ? (
        <IslandMenuRow order={2} name="Branch" value={busy ? "Changing" : repo.branch ?? "None"} panel={(done) => (
          <>
            {repo.branches.length ? (
              <>
                <MenuChoices label="Branch" value={repo.branch ?? null} options={repo.branches.slice(0, 20).map((name) => ({ value: name, label: name, disabled: busy }))} onChoose={(name) => {
                  done();
                  if (name !== repo.branch) void go(name, false);
                }} />
                <MenuLine />
              </>
            ) : null}
            <MenuAction label="New branch" disabled={busy} onPress={() => { done(); setNaming(true); }} />
          </>
        )} />
      ) : null}
      {card.copyId || repo?.git ? (
        <IslandMenuRow order={3} name="Works in" value={card.copyId ? "A separate copy" : busy ? "Changing" : "The project"} panel={(done) => card.copyId ? (
          <MenuAction label="Bring it into the project" about="What changed in the copy goes into the project, and the copy ends" disabled={busy} onPress={() => { done(); void bringIn(); }} />
        ) : (
          <MenuChoices label="Works in" value="project" options={[
            { value: "project", label: "The project", about: "Changes are in its files at once" },
            { value: "copy", label: "A separate copy", about: "The project stays as it is until you bring them in", disabled: busy },
          ]} onChoose={(where) => {
            done();
            if (where === "copy") void separate();
          }} />
        )} />
      ) : null}
      {card.projectId ? <ModeRow projectId={card.projectId} on={card.computer?.name} mode={card.mode} onMode={(mode) => void attempt("That couldn’t be changed", () => set({ artifactId, mode }))} /> : null}
      {naming ? <BranchDialog onClose={() => setNaming(false)} onName={(name) => go(name, true)} /> : null}
    </>
  );
}

function BranchDialog({ onClose, onName }: { onClose: () => void; onName: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  // As git takes it: no spaces.
  const plain = name.trim().replace(/\s+/g, "-");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[380px]" data-autocorrect="off">
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void onName(plain); onClose(); }}>
          <DialogHeader><DialogTitle>New branch</DialogTitle><DialogDescription>It begins from where the project is now. What isn’t committed comes along.</DialogDescription></DialogHeader>
          <Input aria-label="Name" autoFocus value={name} maxLength={100} placeholder="new-level" onChange={(event) => setName(event.target.value)} />
          <DialogFooter><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!plain}>Make the branch</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
