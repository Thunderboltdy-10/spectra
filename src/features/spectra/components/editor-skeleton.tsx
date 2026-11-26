"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { SlowNote } from "@/components/ui/slow-note";
import { cn } from "@/lib/utils";
import { StudioExit } from "./studio-exit";

/*
 * A work's editor on its way: its commands, then the surface that kind of work
 * is made on, so its ghosts settle where the tools and the words will be. Each
 * kind is recognisable before it opens. After a moment it says what it is
 * waiting for (LIFE.md, "Load").
 */

export const EDITOR_SKELETON_TYPES = [
  "document",
  "whiteboard",
  "presentation",
  "spreadsheet",
  "flashcard_deck",
  "quiz",
  "code",
  "planner_task",
  /** A work whose kind is not known yet. */
  "work",
] as const;
export type EditorSkeletonType = (typeof EDITOR_SKELETON_TYPES)[number];

const line = "rounded-full bg-[var(--bg-tertiary)]";
const ragged = (index: number, from: number, spread: number) => `${from - ((index * 17) % spread)}%`;

const NOTES: Record<EditorSkeletonType, string> = {
  document: "Getting the document's editor ready",
  whiteboard: "Getting the whiteboard's tools ready",
  presentation: "Getting the slide editor ready",
  spreadsheet: "Getting the spreadsheet's grid ready",
  flashcard_deck: "Getting the deck ready",
  quiz: "Getting the quiz ready",
  code: "Getting the code editor ready",
  planner_task: "Getting the task ready",
  work: "Opening it",
};

function Commands() {
  return (
    <div data-life-ghost aria-hidden className="flex h-12 shrink-0 items-center gap-2.5 px-4">
      {[64, 28, 28, 28, 72, 28, 28, 52].map((width, index) => (
        <Skeleton bar key={index} className={cn("h-5 shrink-0", index > 4 && "max-sm:hidden")} style={{ width, marginLeft: index === 4 ? 12 : 0 }} />
      ))}
    </div>
  );
}

function Surface({ type }: { type: EditorSkeletonType }) {
  if (type === "whiteboard")
    return (
      <div data-life-ghost className="editor-skeleton-board">
        <Skeleton bar className={cn("absolute left-[9%] top-[12%] h-6 w-[30%]", line)} />
        {[58, 46, 64].map((width, index) => (
          <Skeleton bar key={index} className={cn("absolute left-[9%] h-3", line)} style={{ top: `${22 + index * 5}%`, width: `${width / 2}%` }} />
        ))}
        <Skeleton bar className="absolute left-[54%] top-[18%] h-[26%] w-[30%] rounded-card" />
        <Skeleton bar className="absolute left-[16%] top-[52%] size-24 rounded-full" />
        <Skeleton bar className="absolute left-[44%] top-[58%] h-20 w-[22%] rounded-card" />
      </div>
    );
  if (type === "presentation")
    return (
      <div data-life-ghost className="flex min-h-0 flex-1 gap-4 p-4">
        <span className="flex w-32 shrink-0 flex-col gap-3 max-sm:hidden">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton bar key={index} className="aspect-video w-full" />
          ))}
        </span>
        <span className="grid min-w-0 flex-1 place-items-center">
          <span className="relative block aspect-video w-full max-w-[960px] rounded-card bg-[var(--bg-elevated)] ring-1 ring-[var(--border-subtle)]">
            <Skeleton bar className={cn("absolute left-[9%] top-[16%] h-8 w-[52%]", line)} />
            {[60, 48, 56].map((width, index) => (
              <Skeleton bar key={index} className={cn("absolute left-[9%] h-3.5", line)} style={{ top: `${40 + index * 12}%`, width: `${width}%` }} />
            ))}
          </span>
        </span>
      </div>
    );
  if (type === "spreadsheet")
    return (
      <div data-life-ghost className="min-h-0 flex-1 overflow-hidden px-4">
        <Skeleton bar className="mb-3 h-7 w-full" />
        <span className="grid grid-cols-6 gap-x-6 gap-y-4">
          {Array.from({ length: 18 }, (_, index) => (
            <Skeleton bar key={index} className={cn("h-3.5", line)} style={{ width: ragged(index, 92, 48) }} />
          ))}
        </span>
      </div>
    );
  if (type === "flashcard_deck")
    return (
      <div className="mx-auto grid w-full max-w-[880px] grid-cols-1 gap-4 px-6 pt-4 sm:grid-cols-2">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} data-life-ghost className="grid h-36 content-center justify-items-center gap-3 rounded-card bg-[var(--bg-elevated)] ring-1 ring-[var(--border-subtle)]">
            <Skeleton bar className={cn("h-4", line)} style={{ width: ragged(index, 56, 18) }} />
            <Skeleton bar className={cn("h-3", line)} style={{ width: ragged(index, 38, 14) }} />
          </div>
        ))}
      </div>
    );
  if (type === "quiz")
    return (
      <div data-life-ghost className="mx-auto w-full max-w-[760px] px-6 pt-6">
        <Skeleton bar className={cn("h-3 w-24", line)} />
        <Skeleton bar className={cn("mt-4 h-5 w-4/5", line)} />
        <span className="mt-8 grid gap-3">
          {[0, 1, 2, 3].map((index) => (
            <span key={index} className="flex items-center gap-3">
              <Skeleton bar className="size-5 shrink-0 rounded-full" />
              <Skeleton bar className={cn("h-3.5", line)} style={{ width: ragged(index, 64, 26) }} />
            </span>
          ))}
        </span>
      </div>
    );
  if (type === "code")
    return (
      <div data-life-ghost className="grid min-h-0 flex-1 content-start gap-3 px-5 pt-3">
        {[38, 56, 48, 70, 44, 60, 30, 52, 66, 24].map((width, index) => (
          <span key={index} className="flex items-center gap-5">
            <Skeleton bar className={cn("h-3 w-4 shrink-0", line)} />
            <Skeleton bar className={cn("h-3", line)} style={{ width: `${width}%`, marginLeft: `${[0, 3, 3, 6, 6, 3, 0, 0, 3, 0][index]}%` }} />
          </span>
        ))}
      </div>
    );
  if (type === "planner_task")
    return (
      <div data-life-ghost className="mx-auto w-full max-w-[760px] px-6 pt-8">
        <Skeleton bar className={cn("h-8 w-3/5", line)} />
        <span className="mt-6 flex gap-3">
          {[96, 120, 84].map((width) => (
            <Skeleton bar key={width} className={cn("h-5", line)} style={{ width }} />
          ))}
        </span>
        {[0, 1, 2, 3, 4].map((index) => (
          <Skeleton bar key={index} className={cn("h-3.5", line, index === 0 ? "mt-9" : "mt-3")} style={{ width: ragged(index, 92, 34) }} />
        ))}
      </div>
    );
  // A document, and whatever turns out to be one.
  return (
    <div data-life-ghost className="mx-auto w-full max-w-[760px] px-8 pt-8">
      <Skeleton bar className={cn("h-7 w-1/2", line)} />
      {Array.from({ length: 11 }, (_, index) => (
        <Skeleton bar key={index} className={cn("h-3.5", line, index % 4 === 0 ? "mt-8" : "mt-3")} style={{ width: ragged(index, 98, 34) }} />
      ))}
    </div>
  );
}

/** `chrome` adds the work's own title line, for when not even its frame is there yet. */
export function EditorSkeleton({ type = "work", chrome = false, note }: { type?: EditorSkeletonType; chrome?: boolean; note?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label="Opening editor" data-editor-skeleton={type} className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {chrome ? (
        <div data-life-ghost aria-hidden className="flex h-12 shrink-0 items-center gap-3 px-4">
          <Skeleton bar className="size-5 shrink-0" />
          <Skeleton bar className={cn("h-4 w-48", line)} />
        </div>
      ) : null}
      <Commands />
      <Surface type={type} />
      <SlowNote note={note ?? NOTES[type]} />
      <StudioExit />
    </div>
  );
}

/** For `dynamic(…, { loading })`. */
export const editorSkeleton = (type: EditorSkeletonType) =>
  function EditorOnItsWay() {
    return <EditorSkeleton type={type} />;
  };
