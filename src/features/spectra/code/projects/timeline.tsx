"use client";

import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SpectraRichContent } from "../../components/spectra-rich-content";
import { IncrementalRichContentParser } from "../../rich-content";
import { AskCard } from "./ask-card";
import { countDiff } from "./diff";
import { DiffView } from "./diff-view";
import { localOnly } from "./local-markdown";
import type { CodeAgent, CodeItem } from "./protocol";

const Words = memo(function Words({ text, streaming }: { text: string; streaming: boolean }) {
  const parser = useRef<IncrementalRichContentParser | null>(null);
  const ast = useMemo(() => {
    parser.current ??= new IncrementalRichContentParser();
    return localOnly(parser.current.replace(text, { streaming }));
  }, [text, streaming]);
  return <SpectraRichContent ast={ast} />;
});

type Tool = NonNullable<CodeItem["tool"]>;
const STEP_GLYPHS = new Map<Tool, IconName>([["command", "terminal"], ["edit", "edit"], ["read", "document"], ["search", "search"], ["web", "globe"], ["agent", "agent"], ["other", "tool"]]);
const STEP_WORDS: Record<Tool, [doing: string, done: string, next?: string]> = {
  command: ["Running", "Ran", "About to run"],
  edit: ["Changing", "Changed", "About to change"],
  read: ["Reading", "Read"],
  search: ["Searching", "Searched"],
  web: ["Looking up", "Looked up"],
  agent: ["Asking a helper", "Asked a helper"],
  other: ["Using", "Used"],
};

export function Count({ added, removed }: { added: number | null; removed: number | null }) {
  if (added === null && removed === null) return null;
  return (
    <span className="code-count">
      {added ? <span data-kind="added">+{added}</span> : null}
      {removed ? <span data-kind="removed">−{removed}</span> : null}
    </span>
  );
}

const NO_FILES: NonNullable<CodeItem["files"]> = [];

/** A file in the project, to press. A path that leads anywhere else is only words. */
export const opens = (path: string | undefined): path is string => Boolean(path) && !/^[/~]|^[a-z]:|\\|[\n*?"<>|]|(^|\/)\.\.?(\/|$)|\/$/i.test(path!);

function FilePath({ path, onOpen, className }: { path: string; onOpen: (path: string) => void; className?: string }) {
  return <button type="button" className={cn("code-path", className)} title={`Open ${path}`} onClick={() => onOpen(path)}>{path}</button>;
}

/** `held`: a question is open, so nothing announced has happened yet. */
function Step({ item, held, onOpen }: { item: CodeItem; held: boolean; onOpen: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const tool = item.tool ?? "other";
  const files = item.files ?? NO_FILES;
  const holds = Boolean(item.text?.trim()) || files.some((file) => file.diff);
  const running = item.state === "running";
  const [doing, did, next = doing] = STEP_WORDS[tool];
  const count = useMemo(
    () => files.reduce((sum, file) => { const one = countDiff(file.diff); return { added: sum.added + one.added, removed: sum.removed + one.removed }; }, { added: 0, removed: 0 }),
    [files],
  );
  // One file it read or changed opens beside the thread.
  const path = tool === "read" || tool === "edit" ? (files.length === 1 ? files[0]!.path : files.length ? undefined : item.title) : undefined;
  const file = opens(path) && item.title?.trim() === path ? path : undefined;
  const toggle = () => setOpen((was) => !was);
  const start = (
    <>
      <Icon name={STEP_GLYPHS.get(tool) ?? "tool"} size={16} className="shrink-0 text-[var(--text-tertiary)]" />
      <span className="shrink-0">{item.state === "denied" ? (tool === "edit" ? "Didn’t change" : "Didn’t run") : running ? (held ? next : doing) : did}</span>
    </>
  );
  const end = (
    <>
      {files.length && item.state !== "denied" ? <Count {...count} /> : null}
      {item.state === "failed" ? <span className="shrink-0 text-[var(--text-tertiary)]">didn’t work</span> : null}
      {holds ? <Icon name="chevronRight" size={14} className={cn("code-step-chevron", open && "rotate-90")} /> : null}
    </>
  );
  return (
    <div className="code-step" data-state={item.state}>
      {file ? (
        <div className="code-step-line">
          {holds ? <button type="button" className="code-step-part" aria-expanded={open} onClick={toggle}>{start}</button> : <span className="code-step-part">{start}</span>}
          <FilePath path={file} onOpen={onOpen} className="code-step-title" />
          {holds ? <button type="button" className="code-step-part" tabIndex={-1} aria-hidden onClick={toggle}>{end}</button> : <span className="code-step-part">{end}</span>}
        </div>
      ) : holds ? (
        <button type="button" className="code-step-line" aria-expanded={open} onClick={toggle}>{start}<span className="code-step-title">{item.title?.split("\n")[0]}</span>{end}</button>
      ) : (
        <div className="code-step-line">{start}<span className="code-step-title">{item.title?.split("\n")[0]}</span>{end}</div>
      )}
      {open ? (
        <div className="code-step-body">
          {tool === "command" && item.title?.includes("\n") ? <pre className="code-output">{item.title}</pre> : null}
          {files.map((file) => (
            <div key={file.path}>
              {files.length > 1 ? <p className="code-file-name">{opens(file.path) ? <FilePath path={file.path} onOpen={onOpen} /> : file.path}</p> : null}
              <DiffView diff={file.diff} label={file.path} />
            </div>
          ))}
          {item.text?.trim() ? <pre className="code-output" tabIndex={0}>{item.text}</pre> : null}
        </div>
      ) : null}
    </div>
  );
}

function Thinking({ item }: { item: CodeItem }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="code-step">
      <button type="button" className="code-step-line" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        <Icon name="memory" size={16} className="shrink-0 text-[var(--text-tertiary)]" />
        <span>{item.state === "running" ? "Thinking" : "Thought"}</span>
        <Icon name="chevronRight" size={14} className={cn("code-step-chevron", open && "rotate-90")} />
      </button>
      {open ? <div className="code-step-body code-thinking"><Words text={item.text ?? ""} streaming={item.state === "running"} /></div> : null}
    </div>
  );
}

const Item = memo(function Item({ item, agent, threadId, held, onOpen }: { item: CodeItem; agent: CodeAgent; threadId: string; held: boolean; onOpen: (path: string) => void }) {
  switch (item.kind) {
    case "user":
      return <div className="code-said">{item.text}</div>;
    case "reply":
      return <Words text={item.text ?? ""} streaming={item.state === "running"} />;
    case "thinking":
      return <Thinking item={item} />;
    case "step":
      return <Step item={item} held={held} onOpen={onOpen} />;
    case "ask":
      return <AskCard item={item} agent={agent} threadId={threadId} />;
    case "note":
      return (
        <p className="code-note" data-failed={item.state === "failed" || undefined}>
          {item.state === "failed" ? <Icon name="problem" size={16} accent="var(--danger)" className="mt-0.5 shrink-0" /> : null}
          <span>{item.text}</span>
        </p>
      );
  }
});

export function Timeline({ items, more, onEarlier, agent, threadId, onOpen }: { items: readonly CodeItem[]; more: boolean; onEarlier: () => Promise<void>; agent: CodeAgent; threadId: string; onOpen: (path: string) => void }) {
  const held = items.some((item) => item.state === "waiting");
  // What was read stays where it was on the screen when older items come in above it.
  const list = useRef<HTMLOListElement>(null);
  const stay = useRef<{ item: Element; top: number } | null>(null);
  const first = items[0]?.id;
  useLayoutEffect(() => {
    const kept = stay.current;
    stay.current = null;
    const scroller = kept && list.current?.closest(".code-scroll");
    if (scroller) scroller.scrollTop += kept.item.getBoundingClientRect().top - kept.top;
  }, [first]);
  const earlier = () => {
    const item = list.current?.children[1];
    stay.current = item ? { item, top: item.getBoundingClientRect().top } : null;
    onEarlier().catch(() => { stay.current = null; });
  };
  return (
    <ol ref={list} className="code-timeline" aria-label="Thread">
      {more ? <li className="code-item"><Button variant="ghost" onClick={earlier}>Show earlier</Button></li> : null}
      {items.map((item) => (
        <li key={item.id} className="code-item" data-kind={item.kind} data-open={item.state === "running" || item.state === "waiting" || undefined}>
          <Item item={item} agent={agent} threadId={threadId} held={held && item.state === "running"} onOpen={onOpen} />
        </li>
      ))}
    </ol>
  );
}
