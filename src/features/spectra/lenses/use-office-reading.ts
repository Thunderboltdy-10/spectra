"use client";

import { useEffect, useRef } from "react";
import { hasOlderPptxReading, hasOlderXlsxReading } from "./office-content";

/**
 * A PowerPoint deck or a spreadsheet file read by an older reader is read once
 * more when it is opened to be edited, so it shows what the file shows. One page does it for
 * everyone there, only onto what it was asked about, and never twice a visit.
 */
export function useOfficeReading({ artifactId, type, content, ready, leads, apply }: {
  artifactId: string;
  type: string;
  content: unknown;
  ready: boolean;
  /** Of all the pages open on this file, whether this is the one to write it. */
  leads: () => boolean;
  apply: (content: unknown) => void;
}) {
  const latest = useRef({ content, leads, apply });
  useEffect(() => { latest.current = { content, leads, apply }; });
  const tried = useRef("");
  const due = ready && (type === "sheets" ? hasOlderXlsxReading(content) : type === "presentation" && hasOlderPptxReading(content));
  useEffect(() => {
    if (!due || tried.current === artifactId) return;
    const stop = new AbortController();
    // The page draws first; this waits its turn.
    const timer = window.setTimeout(async () => {
      tried.current = artifactId;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const asked = JSON.stringify(latest.current.content);
        const response = await fetch("/api/spectra/lenses/office", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: `{"action":"read-again","artifactId":${JSON.stringify(artifactId)},"content":${asked}}`,
          signal: stop.signal,
        }).catch(() => undefined);
        const read = response?.ok ? ((await response.json().catch(() => undefined)) as { content?: unknown } | undefined) : undefined;
        if (!read?.content || stop.signal.aborted || !latest.current.leads()) return;
        if (JSON.stringify(latest.current.content) !== asked) continue;
        latest.current.apply(read.content);
        return;
      }
    }, 600);
    return () => { window.clearTimeout(timer); stop.abort(); };
  }, [artifactId, due]);
}
