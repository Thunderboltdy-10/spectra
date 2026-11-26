"use client";

import { useEffect } from "react";
import { reopenNotice } from "@/components/ui/closed-notices";
import { StudioNote } from "../components/studio-note";
import { useProductOnline } from "./use-product-online";

/**
 * One product-wide offline sentence (UX-3, R16). Lives in AppShell chrome so
 * Settings, Library, and the composer share the same truth — not an artifact
 * secret and not a workbench-only strip. Closed, it stays closed until the
 * device has been online again.
 */
export function ProductOfflineBanner() {
  const online = useProductOnline();
  useEffect(() => {
    if (online) reopenNotice("app:offline", "visit");
  }, [online]);
  if (online) return null;
  return (
    <div className="app-notes">
      <StudioNote artifactId="app" identity="offline" tone="warning" keep="visit">
        This device is offline. You can keep editing open artifacts; actions that need a connection wait.
      </StudioNote>
    </div>
  );
}
