"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { presentWork } from "@/features/spectra/artifacts/presentation";
import type { WorkCard } from "@/features/spectra/assistants/contract";
import { EmbedFace } from "@/features/spectra/components/artifact-embed-faces";
import EmbedDocumentFace from "@/features/spectra/components/embed-document-face";
import type { SpectraArtifact, SpectraArtifactEmbed } from "@/features/spectra/data/api";
import { ContinueCard } from "@/features/spectra/work/continue-card";

/*
 * What Spectra draws in a conversation: the line of something it opened, a
 * part of an artifact, and the work to go on with. The same faces as inside
 * ChatGPT and Claude (assistants/view).
 */

export function Opened({ work, onOpen }: { work: SpectraArtifact; onOpen?: () => void }) {
  const Kind = presentWork(work.blueprintKey, work.title).icon;
  return (
    <button type="button" className="ca-opened" onClick={onOpen}>
      <Kind size={18} />
      <span>{work.title}</span>
      <em>Open</em>
    </button>
  );
}

/** A passage of a document, or its cards to turn. */
export function Part({ work, region, onOpen }: { work: SpectraArtifact; region?: string; onOpen?: () => void }) {
  const [shown, setShown] = useState(true);
  const Kind = presentWork(work.blueprintKey, work.title).icon;
  const embed = {
    embedId: `chat:${work._id}`,
    mode: "compact",
    interaction: "interactive",
    versionPolicy: "live",
    state: "ready",
    displayPreferences: { show: "one" },
    source: { artifactId: work._id, blueprintKey: work.blueprintKey, title: work.title, updatedAt: work.updatedAt, snapshot: { content: work.content } },
  } as unknown as SpectraArtifactEmbed;
  return (
    <section className="ca-part" aria-label={work.title}>
      <header>
        <button type="button" className="ca-part-title" onClick={onOpen}>
          <Kind size={18} />
          <span>{work.title}</span>
          <em>Open</em>
        </button>
        <button type="button" className="ca-part-fold" aria-expanded={shown} aria-label={shown ? "Hide the passage" : "Show the passage"} onClick={() => setShown(!shown)}>
          <Icon name="chevronDown" size={16} />
        </button>
      </header>
      {shown ? (
        <div className="ca-part-face">
          {region ? <EmbedDocumentFace content={work.content as Record<string, unknown>} passage={{ id: region }} compact /> : <EmbedFace embed={embed} />}
        </div>
      ) : null}
    </section>
  );
}

export function Works({ cards, onContinue }: { cards: WorkCard[]; onContinue: (card: WorkCard) => void }) {
  return (
    <section className="ca-works" aria-label="Continue">
      <h3>Continue</h3>
      <div className="continue-list">
        {cards.map((card) => <ContinueCard key={card.workUnitId} card={card} onContinue={() => onContinue(card)} />)}
      </div>
    </section>
  );
}
