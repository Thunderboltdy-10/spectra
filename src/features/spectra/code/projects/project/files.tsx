"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Icon } from "@/components/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { FileTree } from "../file-tree";
import { FileView } from "../file-view";
import type { Place, PlaceView } from "../place";

/** The project's files. With room, the tree stays beside the file that is open; without, one takes the other's place. */
export function Files({ place, view, search }: { place: Place; view: PlaceView; search: RefObject<HTMLInputElement | null> }) {
  const [closing, setClosing] = useState<string | null>(null);
  const path = typeof view.side === "object" ? view.side?.path : undefined;
  const file = path ? place.file(path) : undefined;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => void strip.current?.querySelector("[data-on]")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [path]);
  const close = (path: string) => (place.file(path)?.dirty ? setClosing(path) : place.close(path));
  return (
    <div className="code-files-room" data-file={file ? "" : undefined}>
      <FileTree place={place} view={view} search={search} current={path} />
      {file ? (
        <div className="code-files-open">
          <div className="code-tabs">
            <IconButton icon="arrowLeft" size="compact" label="All files" className="code-files-back" onClick={() => place.turnTo("files")} />
            <div ref={strip} role="tablist" aria-label="Open files">
              {view.files.map((one) => {
                const name = one.path.slice(one.path.lastIndexOf("/") + 1);
                return (
                  <div key={one.path} className="code-tab" data-on={one.path === path || undefined}>
                    <button type="button" role="tab" aria-selected={one.path === path} title={one.path} onClick={() => place.turnTo({ path: one.path })} onAuxClick={(event) => event.button === 1 && close(one.path)}>
                      {name}{one.dirty ? <span className="sr-only">, not saved</span> : null}
                    </button>
                    {one.clash ? <Icon name="problem" size={14} accent="var(--warning)" /> : one.dirty ? <Icon name="dot" size={14} className="code-tab-dot" /> : null}
                    <IconButton icon="close" size="compact" label={`Close ${name}`} onClick={() => close(one.path)} />
                  </div>
                );
              })}
            </div>
          </div>
          <FileView key={file.path} place={place} file={file} />
        </div>
      ) : null}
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
    </div>
  );
}
