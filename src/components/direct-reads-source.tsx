"use client";

import { useLayoutEffect, useRef } from "react";
import { useAuth } from "@clerk/nextjs";
import { setDirectReads } from "@/features/spectra/data/direct-reads";

/** Lets the data layer ask Convex itself, with the same session token the live connection uses. */
export function DirectReadsSource({ url }: { url: string }) {
  const { isLoaded, userId, sessionId, sessionClaims, getToken } = useAuth();
  const latest = useRef(getToken);
  latest.current = getToken;
  const audience = sessionClaims?.aud as string | string[] | undefined;
  const native = audience === "convex" || (Array.isArray(audience) && audience.includes("convex"));
  useLayoutEffect(() => {
    if (!isLoaded || !userId) return;
    setDirectReads({ url, token: () => latest.current(native ? undefined : { template: "convex" }) });
    return () => setDirectReads(null);
  }, [isLoaded, native, sessionId, url, userId]);
  return null;
}
