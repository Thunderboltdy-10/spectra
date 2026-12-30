"use client";

import { bridgeUnavailableReason, useBridgeAvailability } from "../bridge/availability";
import { bridgePlatform } from "../bridge/client";
import { useAgentRuntimeStatus } from "./use-agent-runtime";

/**
 * Why Claude and Codex can't answer now, or null. They run on the person's
 * computer, and the server reaches it from any device of theirs: what it said
 * counts, and not whether the app is on this device. Until it has said
 * anything nothing is claimed.
 */
export function useProgramsAway(): string | null {
  const status = useAgentRuntimeStatus();
  const here = bridgeUnavailableReason(useBridgeAvailability());
  if (!here || !status || status.codex.state !== "no-bridge" || status.claude.state !== "no-bridge") return null;
  return bridgePlatform() === "other" ? "Your computer is off, or Spectra isn’t open on it." : here;
}
