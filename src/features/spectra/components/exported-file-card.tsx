"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { ExportedFile } from "../../../../shared/exported-file";
import { EXPORT_FORMATS, type ExportFormat } from "../files/export-plan";
import { FORMAT_ICON } from "../files/format-icons";
import { downloadDocumentBlob } from "./artifact-studio-file-utils";

/*
 * A file the AI made, in the reply. Save makes it again from the artifacts as
 * they are now, on this device: a file from last week would hold last week's
 * words, and nothing of it is kept anywhere.
 */

const sizeOf = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

export function ExportedFileCard({ file }: { file: ExportedFile }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [notes, setNotes] = useState(file.notes);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => () => stopper.current?.abort(), []);
  const format = (Object.hasOwn(EXPORT_FORMATS, file.format) ? file.format : "pdf") as ExportFormat;
  const { label } = EXPORT_FORMATS[format];
  const sent = file.opened;

  const make = async () => {
    const stop = (stopper.current = new AbortController());
    setBusy(true);
    setSaid(null);
    try {
      const { exportWorks } = await import("../files/export-works");
      const made = await exportWorks(file.works, { format, packing: file.packing, name: file.name.replace(/\.[a-z0-9]{1,5}$/i, ""), signal: stop.signal });
      setNotes(made.notes);
      if (made.blob && (await downloadDocumentBlob(made.name, made.blob))) setSaid("Saved");
    } catch (error) {
      if (!stop.signal.aborted) setSaid(error instanceof Error && error.message ? error.message : "The file couldn’t be made. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const facts = [sent ? `In ${label}` : file.printed ? "Sent to the printer" : label, file.count > 1 ? `${file.count} artifacts` : null, file.bytes ? sizeOf(file.bytes) : null].filter(Boolean).join(" · ");
  return (
    <section aria-label={file.name} className="exported-file">
      <Icon name={FORMAT_ICON[format]} size={24} />
      <div className="exported-file-words">
        <p className="exported-file-name">{file.name}</p>
        <p className="exported-file-facts" role="status">{busy ? "Making it now" : said ?? facts}</p>
        {notes.length ? <p className="exported-file-facts">{notes.join(" ")}</p> : null}
      </div>
      {sent
        ? sent.slice(0, 1).map((entry) => <Button key={entry.url} asChild variant="secondary" size="sm"><a href={entry.url} target="_blank" rel="noopener noreferrer">Open</a></Button>)
        : <Button variant="secondary" size="sm" onClick={() => (busy ? stopper.current?.abort() : void make())}>{busy ? "Stop" : file.printed ? "Print again" : "Save"}</Button>}
    </section>
  );
}
