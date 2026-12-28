"use client";

import { useEffect, useMemo, useState } from "react";
import { LoadingRows, ProblemState } from "@/components/ui/page-state";
import { describeFailure } from "@/components/ui/truthful-state";
import { CodeHomeContext } from "../../components/code/code-home";
import { ProjectFace } from "../../components/code/project-face";
import { ArtifactStudio } from "../../components/artifact-studio-part";
import { normalizeCodeContent } from "../model";
import { getSpectraArtifactForDeepLink, type SpectraArtifact } from "../../data/api";

const noop = () => undefined;

/** A project kept in Spectra, with its code: the same editor as everywhere, in the place where code is worked on. */
export function SmallProject({ artifactId, onClose }: { artifactId: string; onClose: () => void }) {
  const [artifact, setArtifact] = useState<SpectraArtifact | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const dirtyIds = useMemo(() => new Set(dirty ? [artifactId] : []), [dirty, artifactId]);
  useEffect(() => {
    const request = new AbortController();
    getSpectraArtifactForDeepLink(artifactId, { signal: request.signal }).then(
      ({ artifact }) => setArtifact(artifact),
      (error: unknown) => request.signal.aborted || setTrouble(describeFailure(error, { fallback: "This project could not be opened." }).message),
    );
    return () => request.abort();
  }, [artifactId]);
  if (trouble) return <div className="code-main code-main--rest"><ProblemState title="This project can’t be opened" detail={trouble} /></div>;
  if (!artifact) return <div className="code-main"><LoadingRows count={3} label="Opening the project" /></div>;
  // A folder's item, on a computer that doesn't have the folder.
  const content = normalizeCodeContent(artifact.content);
  if (content.project) return <div className="code-main code-small"><ProjectFace content={content} artifactId={artifactId} name={artifact.title} /></div>;
  return (
    <div className="code-main code-small">
      <CodeHomeContext value="code">
        <ArtifactStudio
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
