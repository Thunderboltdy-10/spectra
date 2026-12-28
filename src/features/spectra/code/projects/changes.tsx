"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EmptyState, LoadingRows, ProblemState } from "@/components/ui/page-state";
import { cn } from "@/lib/utils";
import { DiffView } from "./diff-view";
import { askCode, type CodeChangedFile } from "./protocol";
import { Count } from "./timeline";

/** What is different in the folder since the thread began, file by file. Read again whenever a turn ends. */
export function Changes({ threadId, version, onOpen }: { threadId: string; version: string; onOpen: (path: string) => void }) {
  const [files, setFiles] = useState<readonly CodeChangedFile[] | null | undefined>(undefined);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [patches, setPatches] = useState<Record<string, { diff?: string | null; trouble?: string }>>({});
  const asked = useRef(0);

  const patch = useCallback(async (path: string) => {
    const at = asked.current;
    const got = await askCode("patch", { threadId, path }).then(({ diff }) => ({ diff }), (error: unknown) => ({ trouble: error instanceof Error ? error.message : "It can’t be shown." }));
    if (at === asked.current) setPatches((now) => ({ ...now, [path]: got }));
  }, [threadId]);

  const opened = useRef<string | null>(null);
  opened.current = open;
  useEffect(() => {
    const at = ++asked.current;
    askCode("changes", { threadId }).then(
      (got) => {
        if (at !== asked.current) return;
        setFiles(got.files);
        setTrouble(null);
        // The one being read stays in view until its new words are here.
        setPatches((now) => (opened.current && now[opened.current] ? { [opened.current]: now[opened.current]! } : {}));
        if (opened.current) void patch(opened.current);
      },
      (error: unknown) => at === asked.current && setTrouble(error instanceof Error ? error.message : "The changes can’t be read."),
    );
  }, [threadId, version, patch]);

  return (
    <div className="code-changes-list">
        {trouble ? <ProblemState compact title="The changes can’t be read" detail={trouble} />
          : files === undefined ? <LoadingRows count={3} label="Reading the changes" />
          : files === null ? <EmptyState compact icon="compare" title="No comparison here" detail="This folder isn’t in git. Each change still shows in the thread." />
          : files.length === 0 ? <EmptyState compact icon="compare" title="Nothing has changed" detail="Changes made since this thread began show here." />
          : files.map((file) => {
              const name = file.path.split("/").at(-1);
              const folder = file.path.slice(0, -(name?.length ?? 0) - 1);
              const shown = open === file.path;
              const got = patches[file.path];
              return (
                <div key={file.path} className="code-changed">
                  <button
                    type="button"
                    className="code-step-line"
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
                  {shown && file.kind !== "removed" ? <Button variant="ghost" className="code-open-file" onClick={() => onOpen(file.path)}>Open the file</Button> : null}
                  {shown && got ? (
                    got.trouble ? <p className="code-note">{got.trouble}</p>
                      : got.diff ? <DiffView diff={got.diff} label={file.path} />
                      : <p className="code-note">{file.added === null ? "This file isn’t text." : "It has no lines to show."}</p>
                  ) : null}
                </div>
              );
            })}
    </div>
  );
}
