"use client";

import { clozeAnswer, clozePrompt, type DeckCard } from "../components/artifact-content-model";
import { SpectraStoredText } from "../components/spectra-rich-content";

/*
 * Flashcards on paper: both sides next to each other with a fold between them,
 * so a sheet can be read, covered or cut into cards.
 */

const address = (assetId: string) => `/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`;

/** A card's words on each side, with the gap of a cloze open in front and filled behind. */
export function cardSides(card: DeckCard) {
  if (card.variant !== "cloze") return { front: card.front, back: card.back };
  const text = /\{\{c\d+::/i.test(card.front) ? card.front : card.back;
  const rest = text === card.front ? card.back : "";
  return { front: clozePrompt(text), back: [clozeAnswer(text), rest].filter((part) => part.trim()).join("\n\n") };
}

function CardPicture({ card, side }: { card: DeckCard; side: "front" | "back" }) {
  const { media } = card;
  if (!media || !media.mediaType.startsWith("image/")) return null;
  const masked = card.variant === "image_occlusion";
  if (!masked && (media.placement ?? "front") !== side) return null;
  return (
    <span className="paper-card-picture">
      {/* eslint-disable-next-line @next/next/no-img-element -- read behind the person's sign-in */}
      <img src={address(media.assetId)} alt={media.altText || media.name} />
      {masked ? (card.occlusions ?? []).map((mask, index) => (
        <span key={mask.id} data-open={side === "back" || undefined} style={{ left: `${mask.x * 100}%`, top: `${mask.y * 100}%`, width: `${mask.width * 100}%`, height: `${mask.height * 100}%` }}>
          {side === "back" ? mask.label || index + 1 : index + 1}
        </span>
      )) : null}
    </span>
  );
}

export function PaperCard({ card }: { card: DeckCard }) {
  const { front, back } = cardSides(card);
  return (
    <div className="paper-card" data-paper-item="">
      <div>
        {front.trim() ? <SpectraStoredText value={front} className="work-embed-card-words" /> : null}
        <CardPicture card={card} side="front" />
        {card.hint ? <small><SpectraStoredText value={card.hint} inline /></small> : null}
      </div>
      <div>
        {back.trim() ? <SpectraStoredText value={back} className="work-embed-card-words" /> : null}
        <CardPicture card={card} side="back" />
        {card.explanation ? <small><SpectraStoredText value={card.explanation} /></small> : null}
      </div>
    </div>
  );
}

export function PaperCards({ title, cards }: { title: string; cards: readonly DeckCard[] }) {
  let section: string | undefined;
  return (
    <>
      <h1 data-paper-item="" data-keep="">{title}</h1>
      {cards.length ? cards.flatMap((card) => {
        const starts = card.section && card.section !== section;
        section = card.section ?? section;
        return [...(starts ? [<h2 key={`section-${card.id}`} data-paper-item="" data-keep="">{card.section}</h2>] : []), <PaperCard key={card.id} card={card} />];
      }) : <p data-paper-item="" className="paper-empty">No cards yet</p>}
    </>
  );
}
