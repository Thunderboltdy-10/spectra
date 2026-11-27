"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { ProblemState } from "@/components/ui/page-state";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import type { MemoryChange, MemoryHead } from "../../../../shared/memory-files";
import { getSpectraMemoryFiles, getSpectraProfile, updateSpectraMemoryFile, type SpectraProfile } from "../data/api";
import { spectraBus } from "../events";
import { AccountSection } from "./account-section";
import { MemoryNotes } from "./memory-notes";
import { PassportImport } from "./passport-import";
import { PassportSpread } from "./passport-spread";

/*
 * The profile: the passport (who the person is and every note Spectra keeps,
 * drawn as one), the ways to bring what another AI knows, the notes open to
 * change, and the account. The island here starts with the Memory agent.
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

  const openNote = (slug: string) => {
    setOpenSlug(slug);
    window.setTimeout(() => document.getElementById(`note-${slug}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
  };
  const addNote = () => {
    setAdding(true);
    window.setTimeout(() => document.getElementById("profile-notes-title")?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
  };

  return (
    <main className="spectra-wave-y relative isolate h-full min-h-0 flex-1 overflow-y-auto" data-spectra-app-surface="true">
      <PageBody className="profile-page">
        <PageHeader title="Profile" description="What Spectra knows about you, all of it in view and yours to change." />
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
              <PassportSpread profile={profile} head={head} onOpenTopic={openNote} onAddNote={addNote} />
            ) : (
              <div className="passport passport--loading" aria-busy="true">
                <Skeleton className="h-[340px] w-full rounded-[var(--radius-xl)]" />
              </div>
            )}
            <PassportImport />
            <section className="profile-section" aria-labelledby="profile-notes-title">
              <div className="profile-section-head">
                <h2 id="profile-notes-title">Spectra’s notes about you</h2>
                <p>Exactly what its AI sees. The about and how-to-work files are read before every message; each note says when it’s read.</p>
              </div>
              {head ? (
                <MemoryNotes
                  head={head}
                  places={profile?.places ?? []}
                  change={change}
                  openSlug={openSlug}
                  onOpen={setOpenSlug}
                  adding={adding}
                  onAdding={setAdding}
                />
              ) : (
                <Skeleton className="h-40 w-full" />
              )}
            </section>
            <AccountSection />
          </>
        )}
      </PageBody>
    </main>
  );
}
