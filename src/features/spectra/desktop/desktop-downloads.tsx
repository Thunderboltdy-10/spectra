"use client";

import { useEffect } from "react";
import { toast } from "@/components/ui/toast";

/** In the Mac app nothing else says a download arrived: WebKit shows no list of its own. */
export function DesktopDownloads() {
  useEffect(() => {
    const heard = (event: Event) => {
      const { name, saved } = (event as CustomEvent<{ name: string | null; saved: boolean }>).detail ?? {};
      if (saved) toast.success(name ? `Saved ${name} to Downloads.` : "Saved to Downloads.");
      else toast.error("The download stopped. Try it again.");
    };
    window.addEventListener("spectra-desktop-download", heard);
    return () => window.removeEventListener("spectra-desktop-download", heard);
  }, []);
  return null;
}
