"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { askGit, type GitHubPull } from "../git-client";
import { sentence, type CodeCard } from "../use-code";

function Asking({ title, detail, confirm, working, ready, onClose, onConfirm, children }: { title: string; detail: string; confirm: string; working: string; ready: boolean; onClose: () => void; onConfirm: () => Promise<void>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setTrouble(null);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      setTrouble(sentence(error));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-[440px]" data-autocorrect="off">
        <form className="grid gap-4" onSubmit={send}>
          <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{detail}</DialogDescription></DialogHeader>
          {children}
          {trouble ? <p role="alert" className="text-caption text-[var(--danger)]">{trouble}</p> : null}
          <DialogFooter><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={busy || !ready}>{busy ? working : confirm}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export const repositoryName = (title: string) => title.normalize("NFKD").replace(/[̀-ͯ]/g, "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 80) || "project";

export function PublishDialog({ card, onClose, onDone }: { card: CodeCard; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(() => repositoryName(card.title));
  const [open, setOpen] = useState(false);
  return (
    <Asking
      title="Put it on GitHub"
      detail="A new repository in your account, with everything that is committed."
      confirm="Make the repository"
      working="Making it"
      ready={Boolean(name.trim())}
      onClose={onClose}
      onConfirm={async () => {
        await askGit("publish", card.artifactId, { name: repositoryName(name), private: !open }, card.computer?.id);
        onDone();
      }}
    >
      <Input aria-label="Name of the repository" autoFocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
      <div className="flex items-center justify-between gap-4 text-ui">
        <span id="code-public"><span className="block">Anyone can see it</span><small className="text-caption text-[var(--text-tertiary)]">{open ? "The code is public on the internet" : "Only you, and people you invite on GitHub"}</small></span>
        <Switch aria-labelledby="code-public" checked={open} onCheckedChange={setOpen} />
      </div>
    </Asking>
  );
}

const titleOf = (branch: string) => {
  const words = branch.split("/").at(-1)!.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function PullDialog({ card, title: branch, onClose, onDone }: { card: CodeCard; title: string; onClose: () => void; onDone: (pull: GitHubPull) => void }) {
  const [title, setTitle] = useState(() => titleOf(branch));
  const [body, setBody] = useState("");
  return (
    <Asking title="Open a pull request" detail={`It asks to bring ${branch} into the main branch. Nothing is merged.`} confirm="Open it" working="Opening it" ready={Boolean(title.trim())} onClose={onClose} onConfirm={async () => onDone((await askGit("open-pull", card.artifactId, { title: title.trim(), body }, card.computer?.id)).pull)}>
      <Input aria-label="Title" autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
      <Textarea aria-label="What it changes" placeholder="What it changes, and why" rows={5} value={body} maxLength={20_000} onChange={(event) => setBody(event.target.value)} />
    </Asking>
  );
}
