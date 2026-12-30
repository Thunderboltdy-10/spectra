"use client";

import { OBJECT_ATTRIBUTE } from "@/components/ui/spectra-targets";

/*
 * Something new that Spectra has made is on the page as soon as it is saved.
 * For whoever sees it being made, it is kept unseen until the cursor has got
 * to it, then drawn: laid out all along, so nothing around it moves. Only a
 * style sheet does it; the page's own elements are not touched.
 */

const quoted = (value: string) => value.replace(/["\\\x00-\x1f]/g, (character) => `\\${character.charCodeAt(0).toString(16)} `);
/** A veil never outlives this, whatever happens to what it waits for. */
const LONGEST_MS = 60_000;
const veils = new Map<string, Veil>();

export class Veil {
  private readonly sheet = document.createElement("style");
  private readonly timer: ReturnType<typeof setTimeout>;
  private readonly on: string;

  constructor(readonly id: string) {
    const key = quoted(id);
    this.on = `:is([${OBJECT_ATTRIBUTE}$=":${key}"], [data-work-source="${key}"], [data-work-unit-drop="${key}"], [data-shelf-select="${key}"], [data-rail-node="${key}"])`;
    document.head.append(this.sheet);
    this.timer = setTimeout(() => this.lift(), LONGEST_MS);
    this.draw(0, 0);
  }

  /** How much of it is there, from its top, and how much of its words, from their start (0 to 1). */
  draw(box: number, words: number) {
    this.sheet.textContent = `${this.on} { clip-path: inset(0 0 ${((1 - box) * 100).toFixed(2)}% 0 round 8px) !important; animation: none !important; } ${this.on} > * { clip-path: inset(0 ${((1 - words) * 100).toFixed(2)}% 0 0) !important; }`;
  }

  lift() {
    clearTimeout(this.timer);
    this.sheet.remove();
    if (veils.get(this.id) === this) veils.delete(this.id);
  }
}

/** Keeps one thing unseen from now on. */
export function veil(id: string): Veil {
  const known = veils.get(id);
  if (known) return known;
  const made = new Veil(id);
  veils.set(id, made);
  return made;
}
