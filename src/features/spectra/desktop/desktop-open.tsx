"use client";

import { useEffect } from "react";
import { ownPath } from "@/lib/own-path";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { COMMAND_HANDOFF_EVENT, handoffInPath } from "./command-handoff";

/**
 * Spectra's window, told by the app to show a page (the Ctrl+Space overlay
 * opening something): it goes there the way a link would, so the island and
 * the shell stay put instead of the whole page loading again. A command the
 * overlay handed over (command-handoff.ts) runs on the page already open.
 */
export function DesktopOpenListener() {
  const router = useSpectraRouter();
  useEffect(() => {
    window.__spectraDesktopOpens = true;
    const onOpen = (event: Event) => {
      const path = (event as CustomEvent<{ path?: unknown }>).detail?.path;
      if (typeof path !== "string" || !ownPath(path)) return;
      const handoff = handoffInPath(path);
      if (handoff) {
        window.dispatchEvent(new CustomEvent(COMMAND_HANDOFF_EVENT, { detail: handoff }));
        return;
      }
      router.push(path);
    };
    window.addEventListener("spectra-desktop-open", onOpen);
    return () => {
      window.removeEventListener("spectra-desktop-open", onOpen);
      window.__spectraDesktopOpens = false;
    };
  }, [router]);
  return null;
}
