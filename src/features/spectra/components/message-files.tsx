"use client";

import { useEffect, useState } from "react";
import { useConvex, useConvexAuth } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { CommandAttachment } from "./command-attachments";

/** A file sent with a message, as its conversation shows it. */
export type ShownFile = {
  name: string;
  size?: number;
  handling?: string;
  /** The picture itself, where it is at hand. */
  preview?: string;
  /** Why it could not be read: it was left out. */
  unread?: string;
};

type StoredFile = { name: string; handling: string; url: string | null };

/** Pictures sent in this visit, so the message shows them at once and without a request. */
const sentPictures = new Map<string, string>();
const SENT_KEPT = 40;
const keyOf = (file: { name: string; size?: number }) => `${file.name}:${file.size ?? 0}`;

export function rememberSentFiles(files: CommandAttachment[]) {
  for (const file of files) {
    if (file.handling !== "image" || !file.data || file.pageOf) continue;
    sentPictures.set(keyOf(file), file.data);
    if (sentPictures.size > SENT_KEPT) sentPictures.delete(sentPictures.keys().next().value!);
  }
}

/** What a message being sent shows of its files. */
export function shownFiles(files: CommandAttachment[]): ShownFile[] {
  return files.filter((file) => !file.pageOf).map(({ name, size, handling, data }) => ({ name, size, handling, ...(handling === "image" && data ? { preview: data } : {}) }));
}

export function filesOfMessage(metadata: Record<string, unknown> | null | undefined): ShownFile[] {
  const rows = metadata?.attachments;
  return Array.isArray(rows)
    ? rows.filter((row): row is ShownFile => Boolean(row) && typeof row === "object" && typeof (row as { name?: unknown }).name === "string")
    : [];
}

/** Stored files of a message, asked for once. */
const storedFiles = new Map<string, Promise<StoredFile[]>>();

function useStoredFiles(runId: string | undefined, wanted: boolean) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [files, setFiles] = useState<StoredFile[]>([]);
  useEffect(() => {
    if (!runId || !wanted || !isAuthenticated) return;
    let live = true;
    let asked = storedFiles.get(runId);
    if (!asked) {
      asked = convex.query(api.spectraRuns.messageFiles, { runId: runId as Id<"spectraAiRuns"> });
      storedFiles.set(runId, asked);
      asked.catch(() => storedFiles.delete(runId));
    }
    asked.then((found) => live && setFiles(found)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [convex, isAuthenticated, runId, wanted]);
  return files;
}

/** The files of one message: pictures as pictures, the rest by name. Each opens when pressed. */
export function MessageFiles({ files, runId }: { files: ShownFile[]; runId?: string }) {
  const [open, setOpen] = useState<{ name: string; url: string } | null>(null);
  const stored = useStoredFiles(runId, files.some((file) => !file.unread));
  if (!files.length) return null;
  const shown = files.map((file, index) => {
    const url = file.preview ?? sentPictures.get(keyOf(file)) ?? stored.find((row) => row.name === file.name)?.url ?? undefined;
    return { ...file, key: `${index}:${keyOf(file)}`, url, opensAt: stored.find((row) => row.name === file.name)?.url ?? undefined };
  });
  const pictures = shown.filter((file) => file.handling === "image" && file.url && !file.unread);
  const others = shown.filter((file) => !pictures.includes(file));
  return (
    <>
      {pictures.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {pictures.map((file) => (
            <button
              key={file.key}
              type="button"
              aria-label={`Open ${file.name}`}
              onClick={() => setOpen({ name: file.name, url: file.url! })}
              className="overflow-hidden rounded-control outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={file.url} alt={file.name} className={cn("object-cover", pictures.length === 1 ? "max-h-56 max-w-full" : "size-24")} />
            </button>
          ))}
        </div>
      ) : null}
      {others.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {others.map((file) => {
            const look = cn(
              "flex max-w-[260px] items-center gap-1.5 rounded-control bg-[color-mix(in_oklab,var(--bg-primary)_72%,transparent)] px-2 py-1 text-micro leading-4",
              file.unread ? "text-[var(--danger)]" : "text-[var(--text-secondary)]",
            );
            const inside = (
              <>
                <Icon name={file.handling === "image" ? "image" : "attach"} size={13} className="shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate">{file.name}</span>
                  {file.unread ? <span className="block">Could not be read</span> : null}
                </span>
              </>
            );
            return file.opensAt && !file.unread ? (
              <a key={file.key} href={file.opensAt} target="_blank" rel="noreferrer" className={cn(look, "hover:text-[var(--text-primary)]")}>
                {inside}
              </a>
            ) : (
              <span key={file.key} title={file.unread} className={look}>
                {inside}
              </span>
            );
          })}
        </div>
      ) : null}
      <Dialog open={Boolean(open)} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="w-fit max-w-[min(92vw,1200px)] gap-3">
          <DialogTitle className="truncate pr-8 text-ui">{open?.name}</DialogTitle>
          {open ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={open.url} alt={open.name} className="max-h-[78vh] max-w-full rounded-control object-contain" />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
