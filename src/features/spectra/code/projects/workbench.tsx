"use client";

import { useEffect, useRef, useSyncExternalStore, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { FileTree } from "./file-tree";
import { FileView } from "./file-view";
import { anythingUnsaved, placeOf, type Place, type PlaceView } from "./place";
import type { CodeAt } from "./protocol";
import { TerminalDrawer } from "./terminal-drawer";

/*
 * A thread, or the start of one, with its place around it: the files and
 * changes at the side, and the person's terminal below.
 */

const nothingUnsaved = (event: BeforeUnloadEvent) => {
  if (anythingUnsaved()) event.preventDefault();
};

function Side({ place, view, changes, search }: { place: Place; view: PlaceView; changes: ReactNode; search: React.RefObject<HTMLInputElement | null> }) {
  const [closing, setClosing] = useState<string | null>(null);
  const { side } = view;
  const path = typeof side === "object" ? side?.path : undefined;
  const file = path ? place.file(path) : undefined;
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => void tabs.current?.querySelector("[data-on]")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [side]);
  const close = (path: string) => (place.file(path)?.dirty ? setClosing(path) : place.close(path));
  return (
    <aside className="code-panel" aria-label="Files and changes">
      <div className="code-tabs">
        <div ref={tabs} role="tablist" aria-label="Files and changes">
          <div className="code-tab" data-on={side === "files" || undefined}><button type="button" role="tab" aria-selected={side === "files"} onClick={() => place.turnTo("files")}>Files</button></div>
          {changes ? <div className="code-tab" data-on={side === "changes" || undefined}><button type="button" role="tab" aria-selected={side === "changes"} onClick={() => place.turnTo("changes")}>Changes</button></div> : null}
          {view.files.map((one) => {
            const name = one.path.slice(one.path.lastIndexOf("/") + 1);
            return (
              <div key={one.path} className="code-tab" data-on={one.path === path || undefined} data-unsaved={one.dirty || undefined}>
                <button type="button" role="tab" aria-selected={one.path === path} title={one.path} onClick={() => place.turnTo({ path: one.path })} onAuxClick={(event) => event.button === 1 && close(one.path)}>
                  {name}{one.dirty ? <span className="sr-only">, not saved</span> : null}
                </button>
                {one.clash ? <Icon name="problem" size={14} accent="var(--warning)" /> : one.dirty ? <Icon name="dot" size={14} className="code-tab-dot" /> : null}
                <IconButton icon="close" size="compact" label={`Close ${name}`} onClick={() => close(one.path)} />
              </div>
            );
          })}
        </div>
        <span className="flex-1" />
        <IconButton icon="close" size="compact" label="Close the panel" onClick={() => place.turnTo(null)} />
      </div>
      {side === "files" ? <FileTree place={place} view={view} search={search} /> : side === "changes" ? changes : file ? <FileView key={file.path} place={place} file={file} /> : null}
      <ConfirmDialog
        open={closing !== null}
        title="Close without saving?"
        detail={`Your edits to ${closing ?? "this file"} aren’t saved.`}
        confirmLabel="Close without saving"
        destructive
        onCancel={() => setClosing(null)}
        onConfirm={() => {
          if (closing) place.close(closing);
          setClosing(null);
        }}
      />
    </aside>
  );
}

export function usePlace(at: CodeAt) {
  const place = placeOf(at);
  return { place, view: useSyncExternalStore(place.subscribe, place.now, place.now) };
}

/** The three things around a thread, each a press away. */
export function WorkbenchButtons({ place, view, changes }: { place: Place; view: PlaceView; changes: boolean }) {
  const files = view.side !== null && view.side !== "changes";
  const lastFile = view.files.at(-1);
  return (
    <div className="flex shrink-0 gap-1">
      <IconButton icon="folderTree" label="Files" shortcut="Control+P" pressed={files} onClick={() => place.turnTo(files ? null : lastFile ? { path: lastFile.path } : "files")} />
      {changes ? <IconButton icon="compare" label="Changes" pressed={view.side === "changes"} onClick={() => place.turnTo(view.side === "changes" ? null : "changes")} /> : null}
      <IconButton icon="terminal" label="Terminal" pressed={view.drawer} onClick={() => place.setDrawer(!view.drawer)} />
    </div>
  );
}

export function Workbench({ place, view: whole, changes = null, children }: { place: Place; view: PlaceView; changes?: ReactNode; children: ReactNode }) {
  // Before a thread there are no changes to show.
  const view = whole.side === "changes" && !changes ? { ...whole, side: null } : whole;
  const frame = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const seen = () => place.setFront(!document.hidden);
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      place.setFront(false);
    };
  }, [place]);
  useEffect(() => {
    window.addEventListener("beforeunload", nothingUnsaved);
    const find = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "p" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      // In a terminal Ctrl+P is the shell's: the command before this one.
      if ((event.target as Element | null)?.closest?.(".code-screen")) return;
      event.preventDefault();
      event.stopPropagation();
      place.turnTo("files");
      requestAnimationFrame(() => search.current?.select());
    };
    window.addEventListener("keydown", find, true);
    return () => {
      window.removeEventListener("beforeunload", nothingUnsaved);
      window.removeEventListener("keydown", find, true);
    };
  }, [place]);
  return (
    <div ref={frame} className="code-thread-frame" data-side={view.side !== null || undefined} data-terminal={view.drawer || undefined}>
      {children}
      {view.side !== null ? (
        <div className="code-side">
          <PanelResizer target={frame} variable="--code-side-width" storageKey="spectra:code:changes" min={320} max={1200} initial={480} edge="left" label="Resize the panel" />
          <Side place={place} view={view} changes={changes} search={search} />
        </div>
      ) : null}
      {view.drawer ? <TerminalDrawer place={place} view={view} frame={frame} /> : null}
    </div>
  );
}
