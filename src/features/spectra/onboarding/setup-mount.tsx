"use client";

import { useConvexAuth } from "convex/react";
import { IslandMark } from "@/components/ui/island-marks";
import { useSpectraPreferences } from "../settings/preference-store";
import { readyPart } from "../shell/ready-part";
import { setupFinishedHere, useSetupDue } from "./setup-state";

/** Setup is for an account's first day, so its screens are read only when it is due. */
export const Setup = readyPart(() => import("./setup").then((module) => module.Setup), () => (
  <section className="spectra-setup" aria-busy="true" aria-label="Setting up Spectra"><IslandMark kind="hidden" /></section>
));

export function SetupMount() {
  const { isAuthenticated } = useConvexAuth();
  const { preferences, accountReady } = useSpectraPreferences();
  const due = useSetupDue(preferences.integrations);
  if (!isAuthenticated || !accountReady || !due || setupFinishedHere()) return null;
  return <Setup />;
}
