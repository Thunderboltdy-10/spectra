import { useEffect, useMemo, useState } from "react";
import { Providers } from "@/components/providers";
import { embedSections } from "../../../../../shared/embed-sections";
import { CARD_NOUNS, itemForRegion, QUESTION_NOUNS, SLIDE_NOUNS } from "../../anchors/locate";
import { EmbedFace } from "../../components/artifact-embed-faces";
import EmbedDocumentFace from "../../components/embed-document-face";
import EmbedSheetFace from "../../components/embed-sheet-face";
import { getSpectraArtifact, type SpectraArtifact, type SpectraArtifactEmbed } from "../../data/api";
import type { ViewPayload } from "../contract";
import { openView } from "./session";

type SnippetView = Extract<ViewPayload, { view: "snippet" }>;

const NOUNS = [...SLIDE_NOUNS, ...CARD_NOUNS, ...QUESTION_NOUNS];

/** One passage, slide, card or sheet of an artifact, drawn as Spectra draws it, in the conversation. */
export function Snippet({ payload, onFailed }: { payload: SnippetView; onFailed: (sentence: string) => void }) {
  const [artifact, setArtifact] = useState<SpectraArtifact | null>(null);
  const id = payload.document.artifactId;
  useEffect(() => {
    let current = true;
    openView()
      .then(() => getSpectraArtifact(id))
      .then(
        (found) => current && setArtifact(found.artifact),
        () => current && onFailed("This couldn't be shown here."),
      );
    return () => {
      current = false;
    };
  }, [id, onFailed]);
  if (!artifact) return <div className="host-snippet-wait" role="status" aria-label="Opening" />;
  return (
    <Providers>
      <Part artifact={artifact} region={payload.region} />
    </Providers>
  );
}

function Part({ artifact, region }: { artifact: SpectraArtifact; region: string }) {
  const content = artifact.content as Record<string, unknown>;
  const passage = useMemo(() => ({ id: region }), [region]);
  if (artifact.blueprintKey === "document") return <EmbedDocumentFace content={content} passage={passage} compact />;
  if (artifact.blueprintKey === "sheets") return <EmbedSheetFace content={content} passage={passage} compact />;
  const section = itemForRegion(embedSections(artifact.blueprintKey, content), { id: region }, NOUNS)?.id;
  const embed = {
    embedId: `snippet:${artifact._id}`,
    mode: "compact",
    interaction: "view_only",
    versionPolicy: "live",
    state: "ready",
    displayPreferences: section ? { show: "section", sections: [section] } : { show: "one" },
    source: { artifactId: artifact._id, blueprintKey: artifact.blueprintKey, title: artifact.title, updatedAt: artifact.updatedAt, snapshot: { content } },
  } as unknown as SpectraArtifactEmbed;
  return <EmbedFace embed={embed} />;
}
