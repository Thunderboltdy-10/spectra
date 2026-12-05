"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ProblemState } from "@/components/ui/page-state";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import type { MemoryChange, MemoryHead, MemoryTopicEntry } from "../../../../shared/memory-files";
import { getSpectraMemoryFiles, getSpectraMemoryTopic, getSpectraProfile, updateSpectraMemoryFile, type SpectraProfile } from "../data/api";
import { spectraBus } from "../events";
import { PassportImport } from "./passport-import";
import { PassportDraft } from "./passport-draft";
import { PassportSpread } from "./passport-spread";

/*
 * Profile › Passport: the passport (who the person is and every note Spectra
 * keeps, drawn as one, each note opening in place), the draft of what Memory
 * read to check, and the steps that bring what another AI knows.
 */

export function ProfileShell() {
  const [profile, setProfile] = useState<SpectraProfile | null>(null);
  const [head, setHead] = useState<MemoryHead | null>(null);
  const [failed, setFailed] = useState(false);
  const [openSlug, setOpenSlug] = useState<string | null>(null);

  const loadHead = useCallback(() => getSpectraMemoryFiles().then(setHead), []);
  const load = useCallback(() => {
    setFailed(false);
    return Promise.all([getSpectraProfile().then(setProfile), loadHead()]).catch(() => setFailed(true));
  }, [loadHead]);
  useEffect(() => {
    void load();
  }, [load]);
  // Memory writes notes while it reads a passport, and after conversations: the page follows.
  useEffect(() => {
    const refresh = () => void loadHead().catch(() => null);
    const offRun = spectraBus.on("threads.changed", refresh);
    const offMemory = spectraBus.on("memory.changed", refresh);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      offRun();
      offMemory();
      window.removeEventListener("focus", onFocus);
    };
  }, [loadHead]);

  const change = useCallback(
    async (next: MemoryChange) => {
      const result = await updateSpectraMemoryFile(next).catch((error: unknown) => ({
        ok: false as const,
        message: error instanceof Error ? error.message : "That couldn’t be saved.",
      }));
      if (result.ok) await loadHead().catch(() => null);
      else toast.error(result.message);
      return result.ok;
    },
    [loadHead],
  );

  /**
   * Forgets a note at once; the toast after it puts the note back as it was, under whoever wrote it. A note
   * written under the same name in between is kept, and the old one comes back beside it.
   */
  const forget = useCallback(
    async (topic: MemoryTopicEntry) => {
      const kept = await getSpectraMemoryTopic(topic.slug).catch(() => null);
      if (!kept) {
        toast.error("That note couldn’t be read, so it wasn’t forgotten. Try again.");
        return;
      }
      setHead((current) => (current ? { ...current, topics: current.topics.filter((entry) => entry.slug !== topic.slug) } : current));
      const result = await updateSpectraMemoryFile({ file: "topic", slug: topic.slug, remove: true }).catch(() => ({ ok: false as const, message: "" }));
      await loadHead().catch(() => null);
      if (!result.ok) {
        toast.error("That note couldn’t be forgotten. Try again.");
        return;
      }
      if (openSlug === topic.slug) setOpenSlug(null);
      toast(`Forgot “${topic.title}”.`, {
        duration: 8_000,
        action: {
          label: "Undo",
          onClick: () => {
            void updateSpectraMemoryFile({
              file: "topic",
              slug: topic.slug,
              title: kept.title,
              summary: kept.summary,
              rewrite: kept.content,
              load: topic.load ?? "ask",
              ...(topic.load === "place" && topic.placeIds?.length ? { placeIds: topic.placeIds } : {}),
              source: topic.source ?? "spectra",
              ...(topic.origin ? { origin: topic.origin } : {}),
              restore: true,
            })
              .then((restored) => {
                if (!restored.ok) throw new Error(restored.message);
                if (restored.message.startsWith("A newer note")) toast.success(restored.message);
                else toast.success(`Put back “${topic.title}”.`);
                return loadHead();
              })
              .catch(() => toast.error(`“${topic.title}” couldn’t be put back.`));
          },
        },
      });
    },
    [loadHead, openSlug],
  );

  const toggleTopic = (slug: string) => setOpenSlug((current) => (current === slug ? null : slug));

  return (
          <div className="profile-main">
            {failed && !head ? (
              <ProblemState
                title="Your profile couldn’t be read"
                detail="Check your connection and try again."
                action={
                  <Button size="sm" variant="secondary" onClick={() => void load()}>
                    Try again
                  </Button>
                }
              />
            ) : (
              <>
                {head ? (
                  <PassportSpread
                    profile={profile}
                    head={head}
                    openSlug={openSlug}
                    onToggleTopic={toggleTopic}
                    change={change}
                    onForget={(topic) => void forget(topic)}
                    onTold={() => void loadHead().catch(() => null)}
                    onAvatar={(avatarUrl) => setProfile((current) => (current ? { ...current, me: current.me ? { ...current.me, avatarUrl } : current.me } : current))}
                  />
                ) : (
                  <div className="passport passport--loading" aria-busy="true">
                    <Skeleton className="h-[340px] w-full rounded-[var(--radius-xl)]" />
                  </div>
                )}
                <PassportDraft />
                <PassportImport />
              </>
            )}
          </div>
  );
}
