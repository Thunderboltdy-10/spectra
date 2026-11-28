"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ProblemState } from "@/components/ui/page-state";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import type { MemoryChange, MemoryHead, MemoryTopicEntry } from "../../../../shared/memory-files";
import { getSpectraMemoryFiles, getSpectraMemoryTopic, getSpectraProfile, updateSpectraMemoryFile, type SpectraProfile } from "../data/api";
import { spectraBus } from "../events";
import { AccountSection } from "./account-section";
import { MemoryNotes } from "./memory-notes";
import { PassportImport } from "./passport-import";
import { PassportSpread } from "./passport-spread";

/*
 * The profile's General page: the passport (who the person is and every note
 * Spectra keeps, drawn as one), the ways to bring what another AI knows, the
 * notes open to change, and the account beside them. The island here starts
 * with the Memory agent.
 */

export function ProfileShell() {
  const [profile, setProfile] = useState<SpectraProfile | null>(null);
  const [head, setHead] = useState<MemoryHead | null>(null);
  const [failed, setFailed] = useState(false);
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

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
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      offRun();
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

  const openNote = (slug: string) => {
    setOpenSlug(slug);
    window.setTimeout(() => document.getElementById(`note-${slug}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
  };
  const addNote = () => {
    setAdding(true);
    window.setTimeout(() => document.getElementById("profile-notes-title")?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
  };

  return (
        <div className="profile-columns">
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
                    onOpenTopic={openNote}
                    onAddNote={addNote}
                    onForget={(topic) => void forget(topic)}
                    onAvatar={(avatarUrl) => setProfile((current) => (current ? { ...current, me: current.me ? { ...current.me, avatarUrl } : current.me } : current))}
                  />
                ) : (
                  <div className="passport passport--loading" aria-busy="true">
                    <Skeleton className="h-[340px] w-full rounded-[var(--radius-xl)]" />
                  </div>
                )}
                {/* Side by side when the column is wide enough for both. */}
                <div className="profile-pair">
                  <PassportImport />
                  <section className="profile-section" aria-labelledby="profile-notes-title">
                    <h2 id="profile-notes-title" className="profile-section-title">Notes about you</h2>
                    {head ? (
                      <MemoryNotes
                        head={head}
                        places={profile?.places ?? []}
                        change={change}
                        openSlug={openSlug}
                        onOpen={setOpenSlug}
                        adding={adding}
                        onAdding={setAdding}
                        onForget={(topic) => void forget(topic)}
                      />
                    ) : (
                      <Skeleton className="h-40 w-full" />
                    )}
                  </section>
                </div>
              </>
            )}
          </div>
          <aside className="profile-aside">
            <AccountSection />
          </aside>
        </div>
  );
}
