"use client";

import { createKeptWork } from "../bridge/device-works";
import { useState } from "react";
import { Loader2, Check, ExternalLink, Bookmark } from "@/components/icons/glyph-icons";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import type { LiveWidget } from "../ai/harness-exchange";
import { WIDGET_LIMITS } from "../widgets/widget-document";
import { readExportedFile } from "../../../../shared/exported-file";
import { ExportedFileCard } from "./exported-file-card";
import { VisualFrame } from "./visual-frame";

/*
 * A show_widget visual in the thread. It sits on the conversation's page like a
 * figure in a book, captioned beneath, and the user can keep it as work.
 */

/** Widgets a saved reply carries in its metadata. */
export function messageWidgets(metadata: Record<string, unknown> | undefined): LiveWidget[] {
  const rows = metadata?.widgets;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const value = row as Record<string, unknown>;
    if (typeof value.id !== "string" || typeof value.title !== "string" || typeof value.html !== "string") return [];
    if (value.html.length > WIDGET_LIMITS.maxHtmlChars) return [];
    const textAt = typeof value.textAt === "number" && Number.isFinite(value.textAt) && value.textAt >= 0 ? value.textAt : undefined;
    const file = value.file ? readExportedFile(value.file) : null;
    return [{ id: value.id, title: value.title, html: value.html, ...(file ? { file } : {}), ...(textAt !== undefined ? { textAt } : {}) }];
  });
}

type SaveState = { status: "idle" } | { status: "saving" } | { status: "saved"; artifactId: string } | { status: "failed"; message: string };

export function ThreadWidget({
  widget,
  threadId,
  onOpenArtifact,
}: {
  widget: LiveWidget;
  threadId?: string;
  onOpenArtifact?: (artifactId: string) => void;
}) {
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const create = useMutation(api.spectraArtifacts.create);

  const saveAsWork = async () => {
    if (save.status === "saving" || save.status === "saved") return;
    setSave({ status: "saving" });
    try {
      const { widgetArtifactArgs } = await import("../widgets/widget-artifact");
      const args = widgetArtifactArgs(widget);
      const result = await createKeptWork(args, (home) =>
        create({ ...args, ...(threadId ? { threadId: threadId as Id<"spectraThreads"> } : {}), ...home }),
      );
      setSave({ status: "saved", artifactId: String(result.artifactId) });
    } catch (error) {
      setSave({ status: "failed", message: readConvexError(error).message || "Could not save this visual. Try again." });
    }
  };

  return (
    <figure data-spectra-widget={widget.id} className="mx-0 mb-6 mt-2 flex flex-col">
      <figcaption className="order-last flex items-center gap-2 border-t border-[var(--border-subtle)] pt-1.5">
        <span className="min-w-0 flex-1 truncate font-display text-caption italic text-[var(--text-secondary)]">{widget.title}</span>
        {save.status === "saved" ? (
          onOpenArtifact ? (
            <button
              type="button"
              onClick={() => onOpenArtifact(save.artifactId)}
              className="inline-flex items-center gap-1 rounded-control px-2 py-1 text-micro font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              Open saved artifact
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-1 text-micro font-semibold text-[var(--text-secondary)]">
              <Check className="h-3.5 w-3.5" aria-hidden />
              Saved
            </span>
          )
        ) : (
          <button
            type="button"
            onClick={() => void saveAsWork()}
            disabled={save.status === "saving"}
            className="inline-flex items-center gap-1 rounded-control px-2 py-1 text-micro font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] disabled:opacity-60"
          >
            {save.status === "saving" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Bookmark className="h-3.5 w-3.5" aria-hidden />
            )}
            Save as artifact
          </button>
        )}
      </figcaption>
      {save.status === "failed" ? (
        <p role="alert" className="order-last pt-1 text-micro text-[var(--text-secondary)]">
          {save.message}
        </p>
      ) : null}
      <VisualFrame title={widget.title} html={widget.html} draftId={widget.id} />
    </figure>
  );
}

/** The widgets a run drew, in the order it drew them. */
export function HarnessWidgets({
  widgets,
  threadId,
  onOpenArtifact,
}: {
  widgets: readonly LiveWidget[] | undefined;
  threadId?: string;
  onOpenArtifact?: (artifactId: string) => void;
}) {
  if (!widgets?.length) return null;
  return (
    <div className="mt-4 space-y-3">
      {widgets.map((widget) => {
        const file = widget.file ? readExportedFile(widget.file) : null;
        return file ? <ExportedFileCard key={widget.id} file={file} /> : <ThreadWidget key={widget.id} widget={widget} threadId={threadId} onOpenArtifact={onOpenArtifact} />;
      })}
    </div>
  );
}
