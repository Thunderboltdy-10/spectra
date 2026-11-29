"use client";

import { useConvexAuth } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { useQuery } from "./use-kept-query";

/*
 * Queries several mounted components read at once. Each is declared here, once,
 * with the same arguments everywhere, so the page holds one subscription to it.
 */

/** The signed-in account's session, or "skip" until Convex has the token. */
export function useAccountSession() {
  const { isAuthenticated } = useConvexAuth();
  return useQuery(api.identity.session, isAuthenticated ? {} : "skip");
}

/** Where the person's school setup stands. */
export function useSchoolOnboardingStatus() {
  const { isAuthenticated } = useConvexAuth();
  return useQuery(api.managebac.onboardingStatus, isAuthenticated ? {} : "skip");
}
