"use client";

import { useEffect, useMemo, useState } from "react";
import { LoadingRows, ProblemState } from "@/components/ui/page-state";
import { describeFailure } from "@/components/ui/truthful-state";
import { CodeHomeContext, type CodeHome } from "../../components/code/code-home";
import { useDeviceWorkAway } from "../../bridge/device-work-away";
import { ArtifactStudio } from "../../components/artifact-studio-part";
import { getSpectraArtifactForDeepLink, type SpectraArtifact } from "../../data/api";

const noop = () => undefined;

/** A project kept in Spectra, which runs in the browser: its app, or its files in the same editor as everywhere. */
export function SmallProject({ artifactId, home, onClose }: { artifactId: string; home: CodeHome; onClose: () => void }) {
  const [artifact, setArtifact] = useState<SpectraArtifact | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const dirtyIds = useMemo(() => new Set(dirty ? [artifactId] : []), [dirty, artifactId]);
  const away = useDeviceWorkAway(artifact ?? {}, true);
  const [again, setAgain] = useState(0);
  // Kept on a computer that was only just away: what came instead of its files is not shown, and it is asked for again.
  const unread = artifact?.bodyUnread === true && away === null;
  useEffect(() => {
    if (!unread) return;
    const timer = window.setTimeout(() => setAgain((count) => count + 1), again ? Math.min(60_000, 1_000 * 2 ** again) : 0);
    return () => window.clearTimeout(timer);
  }, [unread, again]);
  useEffect(() => {
    const request = new AbortController();
    getSpectraArtifactForDeepLink(artifactId, { signal: request.signal }).then(
      ({ artifact }) => setArtifact(artifact),
      (error: unknown) => request.signal.aborted || setTrouble(describeFailure(error, { fallback: "This project could not be opened." }).message),
    );
    return () => request.abort();
  }, [artifactId, again]);
  if (trouble) return <ProblemState title="This project can’t be opened" detail={trouble} />;
  if (!artifact || unread) return <LoadingRows count={3} label="Opening the project" />;
  return (
    <div className="code-small" data-home={home}>
      <CodeHomeContext value={home}>
        <ArtifactStudio
          key={home}
          mode="tab"
          artifact={artifact}
          artifacts={[artifact]}
          tabs={[]}
          dirtyIds={dirtyIds}
          sourceLabel="Code"
          onClose={onClose}
          onExpand={noop}
          onActivateTab={noop}
          onCloseTab={onClose}
          onDirtyChange={(_id, value) => setDirty(value)}
        />
      </CodeHomeContext>
    </div>
  );
}
