"use client";

import { IconButton } from "@/components/ui/icon-button";

/** Back and forward, first in the bar of every place in the Library, a work included. Home joins them where no path starts with it. */
export function PlaceNav({ onBack, onForward, onTop }: { /** Absent while there is nowhere to go that way. */ onBack?: () => void; onForward?: () => void; onTop?: () => void }) {
  return (
    <div role="group" aria-label="Move around" className="place-nav">
      <IconButton icon="arrowLeft" label="Back" disabled={!onBack} onClick={onBack} />
      <IconButton icon="arrowRight" label="Forward" disabled={!onForward} onClick={onForward} />
      {onTop ? <IconButton icon="home" label="Library home" onClick={onTop} /> : null}
    </div>
  );
}
