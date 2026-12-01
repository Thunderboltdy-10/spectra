"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import { ArrowLeft, BookmarkPlus, Inbox, Pencil, X } from "@/components/icons/glyph-icons";
import { IconButton } from "@/components/ui/icon-button";
import { PageHeader } from "@/components/ui/page-header";
import { ReadingSkeleton } from "@/components/ui/page-skeletons";
import { EmptyState } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import type { BarCommand } from "@/components/ui/adaptive-bar";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { ArtifactContent } from "../pages/public-share-shell";
import { fullTime } from "../mail/when-words";
import { errorWords, initials, personHue } from "./sharing-words";

/*
 * A copy someone sent (11-sharing.md, "Send a copy"): read as it was sent,
 * costing the reader nothing. Edit makes it theirs, a copy in their Library,
 * and opens it there; Add to my Library does the same and stays here.
 */

const SHARED_VIEW = "/library?view=shared";

export function SentCopyReader({ sentCopyId }: { sentCopyId: string }) {
  const id = sentCopyId as Id<"sentCopies">;
  const copy = useQuery(api.sentCopies.open, useAuthedArgs({ sentCopyId: id }));
  const markOpened = useMutation(api.sentCopies.markOpened);
  const keep = useMutation(api.sentCopies.keep);
  const remove = useMutation(api.sentCopies.removeFromShared);
  const router = useRouter();
  const [busy, setBusy] = useState<"edit" | "keep" | "remove" | null>(null);
  const marked = useRef<number | null>(null);

  // Opening it is what settles "Not opened yet", and a newer version once read.
  useEffect(() => {
    if (!copy || copy.mine || marked.current === copy.version) return;
    marked.current = copy.version;
    void markOpened({ sentCopyId: id }).catch(() => undefined);
  }, [copy, id, markOpened]);

  if (copy === undefined) return <ReadingSkeleton label="Opening the copy" />;
  if (copy === null)
    return (
      <div className="sent-reader">
        <EmptyState icon={Inbox} title="This copy is no longer shared with you" detail="It may have been unsent, or removed from your Shared with me." />
      </div>
    );

  const run = async (kind: "edit" | "keep" | "remove") => {
    setBusy(kind);
    try {
      if (kind === "remove") {
        await remove({ sentCopyId: id });
        toast.success("Removed from Shared with me.");
        router.push(SHARED_VIEW);
        return;
      }
      const kept = copy.keptArtifactId ? { artifactId: copy.keptArtifactId, made: false } : await keep({ sentCopyId: id });
      if (kind === "edit") router.push(`/library/${kept.artifactId}`);
      else toast.success(kept.made ? "Added to your Library." : "It is already in your Library.");
    } catch (error) {
      toast.error(errorWords(error));
    } finally {
      setBusy(null);
    }
  };

  const commands: BarCommand[] = copy.mine
    ? []
    : copy.keptArtifactId
      ? [{ id: "open-copy", icon: <Pencil className="size-4" />, label: "Open your copy", labelPolicy: "always", onSelect: () => router.push(`/library/${copy.keptArtifactId}`) }]
      : [
          { id: "remove", icon: <X className="size-4" />, label: "Remove from Shared with me", disabled: busy !== null, onSelect: () => void run("remove") },
          { id: "keep", icon: <BookmarkPlus className="size-4" />, label: "Add to my Library", labelPolicy: "always", disabled: busy !== null, onSelect: () => void run("keep") },
          { id: "edit", icon: <Pencil className="size-4" />, label: busy === "edit" ? "Making it yours…" : "Edit", labelPolicy: "always", disabled: busy !== null, onSelect: () => void run("edit") },
        ];

  return (
    <div className="sent-reader" data-spectra-app-surface="true">
      <PageHeader
        level="nested"
        title={copy.title}
        lead={<IconButton label="Back to Shared with me" icon={<ArrowLeft className="size-4" />} onClick={() => router.push(SHARED_VIEW)} />}
        commands={commands}
        barLabel="Sent copy commands"
      />
      <div className="sent-reader-body">
        <aside className="sent-reader-from" style={{ "--face-hue": personHue(copy.from.accountId) } as CSSProperties}>
          <span className="shared-slip-face is-large" aria-hidden>
            {initials(copy.from.name)}
          </span>
          <div className="min-w-0">
            <p className="sent-reader-who">
              {copy.mine ? "You sent this" : `${copy.from.name} sent you this`}
              {copy.place ? ` in ${copy.place.title}` : ""}
            </p>
            <p className="sent-reader-when">
              {fullTime(copy.updatedAt)}
              {copy.version > 1 ? `, version ${copy.version}` : ""}
            </p>
            {copy.message ? <blockquote className="sent-reader-message">{copy.message}</blockquote> : null}
          </div>
          {!copy.mine && !copy.keptArtifactId ? <p className="sent-reader-hint">Reading it costs you nothing. Edit makes it yours.</p> : null}
        </aside>
        <ArtifactContent artifact={{ artifactId: copy.sentCopyId, title: copy.title, summary: copy.summary, blueprintKey: copy.blueprintKey, content: copy.content, updatedAt: copy.updatedAt }} />
      </div>
    </div>
  );
}
