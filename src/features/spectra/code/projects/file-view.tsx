"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, ProblemState } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { isKeyFile } from "../model";
import type { OpenFile, Place } from "./place";
import { askCode } from "./protocol";
import { codeStore } from "./store";

const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false });

const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** It changed on the computer under the person's own edits. Nothing is written until they say which stays. */
function Clash({ place, file, comparing, onCompare, told }: { place: Place; file: OpenFile; comparing: boolean; onCompare: (comparing: boolean) => void; told: (what: Promise<string | null>) => void }) {
  const clash = file.clash!;
  const words = clash.gone ? "This file was deleted on your computer. Your edits are still here."
    : clash.text === null ? "This file changed on your computer and isn’t text any more. Copy your edits if you need them."
    : "This file changed on your computer since you began editing. Nothing was saved over it.";
  return (
    <div className="code-clash" role="status">
      <p>{words}</p>
      <div className="code-ask-actions">
        {clash.text !== null ? <Button variant="ghost" aria-pressed={comparing} onClick={() => onCompare(!comparing)}>{comparing ? "Stop comparing" : "Compare"}</Button> : null}
        {clash.text !== null || clash.gone ? <Button variant="ghost" onClick={() => { onCompare(false); told(place.keepMine(file.path)); }}>{clash.gone ? "Save it again" : comparing ? "Save what is here" : "Keep mine"}</Button> : null}
        <Button variant="ghost" onClick={() => { onCompare(false); place.takeTheirs(file.path); }}>{clash.gone ? "Close it" : "Take the new one"}</Button>
      </div>
    </div>
  );
}

/** Which file the Library shows of this project: this one, or by itself its README. */
function ShownInLibrary({ place, path }: { place: Place; path: string }) {
  const projectId = "project" in place.at ? place.at.project : null;
  const project = codeStore.now().projects.find((one) => one.id === projectId);
  if (!project?.library) return null;
  const shown = project.shows === path;
  return (
    <OverflowMenu
      label="More for this file"
      size={28}
      items={[{ key: "show", label: shown ? "Show the README in the Library" : "Show this in the Library", icon: "library" }]}
      onSelect={() => void askCode("set-project", { projectId: project.id, shows: shown ? "" : path }).then(
        () => toast.success(shown ? "The Library shows the README" : "The Library shows this file"),
        (error: unknown) => toast.error("That couldn’t be changed", { description: error instanceof Error ? error.message : undefined }),
      )}
    />
  );
}

export function FileView({ place, file }: { place: Place; file: OpenFile }) {
  const [comparing, setComparing] = useState(false);
  const told = (what: Promise<string | null>) => void what.then((trouble) => trouble && toast.error("It couldn’t be saved", { description: trouble }));
  const save = () => {
    if (file.clash) toast.info("First say which version stays");
    else told(place.save(file.path));
  };
  if (file.is === "trouble") return <ProblemState compact title="This file can’t be opened" detail={file.trouble} />;
  if (file.is === "binary") return <EmptyState compact icon="document" title="This file isn’t text" detail={`${sizeOf(file.size)}. Open it with its own app.`} />;
  if (file.is === "large") return <EmptyState compact icon="document" title="This file is too large to open here" detail={`${sizeOf(file.size)}. Open it with its own app, or read part of it in the terminal.`} />;
  return (
    <div className="code-file">
      <div className="code-file-head">
        <span title={file.path} className="flex-1">{file.path}</span>
        <Button variant="ghost" disabled={!file.dirty || file.saving} onClick={save}>{file.dirty || file.saving ? "Save" : "Saved"}</Button>
        {isKeyFile(file.path) ? <span className="text-micro text-[var(--text-secondary)]">Spectra never saves this file</span> : <ShownInLibrary place={place} path={file.path} />}
      </div>
      {file.clash ? <Clash place={place} file={file} comparing={comparing} onCompare={setComparing} told={told} /> : null}
      {file.is === "text" ? <CodeEditor place={place} file={file} comparing={comparing} onSave={save} /> : null}
    </div>
  );
}
