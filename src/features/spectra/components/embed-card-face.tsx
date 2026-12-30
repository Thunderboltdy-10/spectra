"use client";

import { useState } from "react";
import { cardSides } from "../files/paper-cards";
import type { DeckCard } from "./artifact-content-model";
import { SpectraStoredText } from "./spectra-rich-content";

const address = (assetId: string) => `/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`;

function CardPicture({ card, back }: { card: DeckCard; back: boolean }) {
  const { media } = card;
  if (!media?.mediaType.startsWith("image/")) return null;
  const masked = card.variant === "image_occlusion";
  if (!masked && (media.placement ?? "front") !== (back ? "back" : "front")) return null;
  return (
    <span className="work-embed-card-picture">
      {/* eslint-disable-next-line @next/next/no-img-element -- read behind the person's sign-in */}
      <img src={address(media.assetId)} alt={media.altText || media.name} />
      {masked ? (card.occlusions ?? []).map((mask, index) => (
        <span key={mask.id} data-open={back || undefined} style={{ left: `${mask.x * 100}%`, top: `${mask.y * 100}%`, width: `${mask.width * 100}%`, height: `${mask.height * 100}%` }}>
          {back ? mask.label || index + 1 : index + 1}
        </span>
      )) : null}
    </span>
  );
}

/* Turning a card reads the work and never changes it, so an embedded deck can
   always be studied where it sits. */
export default function EmbedCardFace({ card }: { card: DeckCard }) {
  const [turned, setTurned] = useState(false);
  const [hinted, setHinted] = useState(false);
  const sides = cardSides(card);
  const words = turned ? sides.back : sides.front;
  return (
    // The whole card turns, by the button that covers it; the hint has one of its own above.
    <div className="work-embed-flashcard" data-side={turned ? "back" : "front"} onClick={() => setTurned((value) => !value)}>
      <button type="button" className="work-embed-card-turn" aria-label={turned ? "Show the question" : "Show the answer"} />
      <span key={String(turned)} className="work-embed-turn">
        <CardPicture card={card} back={turned} />
        {words.trim() || !card.media ? <SpectraStoredText value={words} fallback="Empty card" className="work-embed-card-words" /> : null}
        {turned && card.explanation ? <small><SpectraStoredText value={card.explanation} inline /></small> : null}
        {!turned && card.hint && hinted ? <small><SpectraStoredText value={card.hint} inline /></small> : null}
      </span>
      {!turned && card.hint && !hinted ? <button type="button" className="work-embed-card-hint" onClick={(event) => { event.stopPropagation(); setHinted(true); }}>Hint</button> : null}
    </div>
  );
}
