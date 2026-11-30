"use client";

import type { CSSProperties } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CONNECTION_PALETTE, type Ability, type AbilityState, type CloudProvider, type ConnectionColour } from "../connectors/cloud-links";
import { ABILITY_LOOK, abilityWord } from "./model";

/*
 * The small pieces every Connections page shares: a connection's glyph tile
 * in its colour, the six colour swatches and an ability chip.
 */

const COLOUR_NAME: Record<ConnectionColour, string> = { blue: "Blue", green: "Green", violet: "Violet", orange: "Orange", red: "Red", yellow: "Yellow" };

/** A connection's glyph on a tile washed in its colour. */
export function GlyphTile({ glyph, tint, size = 40, className }: { glyph: IconName; tint: string; size?: number; className?: string }) {
  return (
    <span className={cn("cx-tile", className)} data-tint={/^var\(--(accent|text-)/.test(tint) ? undefined : ""} style={{ "--cx-tint": tint, "--cx-size": `${size}px` } as CSSProperties} aria-hidden>
      <Icon name={glyph} size={Math.round(size * (glyph === "add" ? 0.5 : 0.72))} />
    </span>
  );
}

/** The six prism colours as one row; the chosen one rings, and a new pick ripples. */
export function ColourSwatches({ value, onPick, label = "Colour" }: { value?: string; onPick: (colour: ConnectionColour) => void; label?: string }) {
  return (
    <div className="cx-swatches" role="radiogroup" aria-label={label}>
      {CONNECTION_PALETTE.map((colour) => (
        <button
          key={colour}
          type="button"
          role="radio"
          aria-checked={value === colour}
          aria-label={COLOUR_NAME[colour]}
          title={COLOUR_NAME[colour]}
          className="cx-swatch"
          style={{ "--cx-tint": `var(--hue-${colour})` } as CSSProperties}
          onClick={() => onPick(colour)}
        />
      ))}
    </div>
  );
}

/**
 * What an account brings, as a chip: filled in its colour when on, faint when
 * the provider offers it but it's off (pressing switches it on), and quiet
 * with "Soon" while it isn't built.
 */
export function AbilityChip({
  ability,
  state,
  provider,
  onSwitchOn,
}: {
  ability: Ability;
  state: AbilityState;
  provider?: CloudProvider;
  onSwitchOn?: () => void;
}) {
  const word = abilityWord(provider, ability);
  const chip = (
    <span className="cx-chip" data-state={state}>
      <Icon name={ABILITY_LOOK[ability].glyph} size={11} />
      {word}
    </span>
  );
  if (state === "not_yet") return <Tooltip label={`${word} is coming soon`}>{chip}</Tooltip>;
  if ((state === "off" || state === "needs_permission") && onSwitchOn)
    return (
      <Tooltip label={state === "off" ? `Use ${word.toLowerCase()} from this account` : `Give permission for ${word.toLowerCase()}`}>
        <button
          type="button"
          className="cx-chip"
          data-state={state}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onSwitchOn();
          }}
        >
          <Icon name="add" size={11} />
          {word}
        </button>
      </Tooltip>
    );
  return chip;
}
