"use client";

import { createContext, useContext } from "react";
import { IconButton } from "@/components/ui/icon-button";

/** How the artifact on screen is closed, for what stands in its place before its own bar is there. */
export const StudioExitContext = createContext<(() => void) | null>(null);

/** The artifact's close button while it has no bar of its own: opening, away on another computer, waiting for OneNote. */
export function StudioExit() {
  const close = useContext(StudioExitContext);
  if (!close) return null;
  return <IconButton icon="close" label="Close" className="absolute right-3 top-2 z-chrome" data-studio-exit="" onClick={close} />;
}
