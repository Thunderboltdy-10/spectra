"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/*
 * What is open beside the page stands in one place on every page (SHELL.md):
 * at the sheet's right edge, from its top to its foot, its row of tabs level
 * with the page's own. The Library and a workspace keep what they have open in
 * their own hands, so it is drawn by them and put there. Only where it has to
 * lie over the page does it stay in the page, under the page's tabs, which
 * are the way back.
 */

const SLOT = "spectra-beside-slot";

export const BesideSlot = () => <div id={SLOT} className="contents" />;

/** How wide what stands there is: the page beside it had that room too. */
export function besideRoom() {
  let room = 0;
  for (const panel of document.getElementById(SLOT)?.querySelectorAll<HTMLElement>("[data-studio-panel]") ?? []) room += panel.offsetWidth;
  return room;
}

/** How wide a thread or page of the side's own stands there (components/route-side-panel-host.tsx). */
export const sideHostRoom = () => document.querySelector<HTMLElement>(".pane-side[data-pane='side']:not([hidden])")?.offsetWidth ?? 0;

export function BesidePlace({ over, children }: { over: boolean; children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);
  // One element for as long as it is open: moved between its two places, what is in it stays as it is.
  const [holder, setHolder] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = document.createElement("div");
    element.className = "contents";
    setHolder(element);
    return () => element.remove();
  }, []);
  useLayoutEffect(() => {
    if (!holder) return;
    const place = (over ? null : document.getElementById(SLOT)) ?? page.current;
    if (place && holder.parentElement !== place) place.append(holder);
  }, [holder, over]);
  return (
    <>
      <div ref={page} className="contents" />
      {holder ? createPortal(children, holder) : null}
    </>
  );
}
