"use client";

import { type } from "./making";
import type { Hand } from "./hand";
import { clipOf, drawn, placeOf, type Place } from "./place";

/*
 * A new name is on the page as soon as it is saved, which is before the cursor
 * has got there. The old one is kept in its place until then; the new one is
 * typed over it, the way a person renames.
 */

/** A name never stays the old one longer than this, whatever happens to the cursor. */
const LONGEST_MS = 12_000;

export type HeldName = { type: (hand: Hand, goOn: () => boolean) => Promise<void>; lift: () => void };

function texts(element: HTMLElement) {
  const found: Text[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) found.push(node);
  return found;
}

/** Watches one row or card for its new name, from before it arrives. */
export function holdName(element: HTMLElement, name: string): HeldName {
  const was = new Map(texts(element).map((node) => [node, node.data]));
  let held: Text | null = null;
  const look = () => {
    if (held) {
      // The page wrote it again: what is held stays held.
      if (held.data === name && !typing) held.data = was.get(held) ?? name;
      return;
    }
    for (const [node, before] of was)
      if (node.isConnected && node.data.trim() === name && before.trim() !== name) {
        held = node;
        node.data = before;
        return;
      }
  };
  let typing = false;
  const watcher = new MutationObserver(look);
  watcher.observe(element, { subtree: true, childList: true, characterData: true });
  const timer = setTimeout(() => lift(), LONGEST_MS);
  function lift() {
    clearTimeout(timer);
    watcher.disconnect();
    if (held?.isConnected && held.data !== name) held.data = name;
    held = null;
  }
  const caret = (): Place => {
    const place = placeOf(held?.parentElement ?? element);
    return {
      ...place,
      element: undefined,
      read: () => {
        const on = held?.parentElement;
        const clip = on && drawn(on) ? clipOf(on) : null;
        if (!held || !on || !clip) return null;
        const range = document.createRange();
        range.selectNodeContents(held);
        const box = range.getClientRects?.()[0] ?? on.getBoundingClientRect();
        return { point: { x: held.data === "\u200b" ? box.left : box.right, y: box.top + box.height / 2 }, clip, height: (parseFloat(getComputedStyle(on).fontSize) || 14) * 1.3 };
      },
    };
  };
  return {
    lift,
    type: async (hand, goOn) => {
      // It may still be on its way from the server.
      for (let waited = 0; !held && waited < 1_800 && goOn() && element.isConnected; waited += 60) await new Promise((resolve) => setTimeout(resolve, 60));
      const node = held as Text | null;
      if (node) {
        await hand.aim(`name:${name}`, caret(), "write");
        typing = true;
        // Empty, its line would lose its height.
        node.data = "\u200b";
        await type(hand, `name:${name}`, caret, name, (text) => void (node.data = text), goOn);
      }
      lift();
    },
  };
}
