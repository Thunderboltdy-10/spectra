"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { outsideAddress } from "./outside-pictures";

/*
 * Pictures in words that arrive: a reply, a comment, feedback. One of ours,
 * and one a web search gave, shows by itself. Any other waits for a press,
 * because loading it tells its site whatever its address says
 * (outside-pictures.ts).
 */

/** Which outside pictures load by themselves here. Null: an artifact the person opened, where all do. */
export const PicturesHeld = createContext<{ known: ReadonlySet<string>; /** Still being written: nothing to press yet. */ writing: boolean } | null>(null);

export function usePictureGate() {
  const held = useContext(PicturesHeld);
  const [shown, setShown] = useState(false);
  const loads = useCallback(
    (value: string) => {
      if (!held || shown) return true;
      const outside = outsideAddress(value, typeof location === "undefined" || !/^https?:/.test(location.origin) ? undefined : location.origin);
      return !outside || held.known.has(outside);
    },
    [held, shown],
  );
  return useMemo(() => ({ loads, writing: Boolean(held?.writing), show: () => setShown(true) }), [held, loads]);
}

const siteOf = (address: string) => outsideAddress(address)?.split("/")[2]?.replace(/^www\./, "") ?? "another site";

/** In place of a picture that waits. It says where the picture would come from. */
export function HeldPicture({ address, onShow }: { address: string; onShow: () => void }) {
  return (
    <Button variant="secondary" size="sm" onClick={onShow}>
      <Icon name="image" size={14} />
      Show picture from {siteOf(address)}
    </Button>
  );
}

/** The same for a figure or panel with pictures in it. */
export function ShowPictures({ onShow }: { onShow: () => void }) {
  return (
    <Button variant="secondary" size="sm" className="mt-2" onClick={onShow}>
      <Icon name="image" size={14} />
      Show pictures from the web
    </Button>
  );
}
