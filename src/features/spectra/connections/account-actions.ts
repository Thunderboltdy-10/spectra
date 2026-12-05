"use client";

import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { toast } from "@/components/ui/toast";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { connectHref, hereForReturn, type Ability, type CloudProvider } from "../connectors/cloud-links";

/** A failure as one plain sentence, without its code. */
export function plainFailure(error: unknown, fallback = "That didn't work. Try again.") {
  const message = error instanceof Error ? readConvexError(error).message || error.message : String(error ?? "");
  return message.replace(/^[A-Z][A-Z0-9_]+:\s*/, "").trim() || fallback;
}

/** The provider's own sign-in again for this account: to reconnect, or to add a permission. */
export function reconnect(provider: CloudProvider, connectionId: string, abilities?: readonly Ability[]) {
  window.location.assign(connectHref(provider, hereForReturn(), { connectionId, ...(abilities ? { abilities } : {}) }));
}

/**
 * Switching an ability on or off. On asks the provider only for what's new
 * (incremental consent); off stops Spectra using it at once.
 */
export function useSwitchAbility(options: { onConsent?: (ability: Ability) => void } = {}) {
  const setAbility = useMutation(api.cloudConnections.setAbility);
  return async (connection: { _id: string; provider: CloudProvider }, ability: Ability, on: boolean) => {
    try {
      const result = await setAbility({ connectionId: connection._id as never, ability, on });
      // Asked to gather instead: several new permissions, then one sign-in for all of them.
      if (result.status === "consent") {
        if (options.onConsent) options.onConsent(ability);
        else reconnect(connection.provider, connection._id, [ability]);
      }
      return result.status;
    } catch (error) {
      toast.error(plainFailure(error), { action: { label: "Try again", onClick: () => void setAbility({ connectionId: connection._id as never, ability, on }) } });
      return null;
    }
  };
}
