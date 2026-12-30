"use client";

import type { Hand } from "./hand";
import { HAND_PACE } from "./motion";
import { clipOf, drawn, placeOf, type Place } from "./place";

/* Typing into a field, letter by letter. It is written to, never focused. */

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One letter of a name, at the pace of quick typing; a long name goes quicker. */
export const letterMs = (length: number) => Math.min(78 / HAND_PACE, 1_100 / Math.max(1, length));

let ruler: CanvasRenderingContext2D | null = null;
function widthOf(text: string, field: HTMLElement) {
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) return text.length * 8;
  const style = getComputedStyle(field);
  ruler.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return ruler.measureText(text).width + text.length * (parseFloat(style.letterSpacing) || 0);
}

/** Where the caret is in a one-line field, after what it holds. */
export function caretIn(field: HTMLElement, said: () => string): Place {
  const place = placeOf(field);
  return {
    ...place,
    element: undefined,
    read: () => {
      const clip = drawn(field) ? clipOf(field) : null;
      if (!clip) return null;
      const box = field.getBoundingClientRect();
      const style = getComputedStyle(field);
      const left = box.left + (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.paddingLeft) || 0);
      const size = parseFloat(style.fontSize) || 14;
      return { point: { x: Math.min(box.right - 4, left + widthOf(said(), field) - field.scrollLeft), y: box.top + box.height / 2 }, clip, height: size * 1.3 };
    },
  };
}

/** What a field of React's hears as typing. */
export function setField(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Types a name letter by letter. False once it had to stop. */
export async function type(hand: Hand, key: string, place: (said: () => string) => Place, name: string, write: (text: string) => void, goOn: () => boolean): Promise<boolean> {
  let said = "";
  if ((await hand.aim(key, place(() => said), "write")) === "dropped") return false;
  const each = letterMs(name.length);
  for (const letter of name) {
    if (!goOn()) return false;
    said += letter;
    write(said);
    await pause(each * (letter === " " ? 1.6 : 1));
  }
  await pause(120);
  return goOn();
}
