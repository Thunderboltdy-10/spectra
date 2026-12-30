"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect } from "react";
import {
  joinHrefForToken,
  readJoinTokenCookie,
} from "@/lib/invitation-session";
import { ownPath } from "@/lib/own-path";

const APP_HOME = "/workspace";

/**
 * After Clerk signs in, the first client navigation can still render a
 * signed-out RSC payload for `/`. A full document load carries the session
 * cookies, so the workspace actually mounts. This is that load.
 */
export function SignedInContinue({ to, keepQuery = false }: { to?: string; /** Takes the address's own query along. */ keepQuery?: boolean }) {
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const explicitTarget =
      to && ownPath(to) ? `${to}${keepQuery ? window.location.search : ""}` : "";
    const joinToken = readJoinTokenCookie(document.cookie);
    const recoveredJoin = joinToken ? joinHrefForToken(joinToken) : "";
    const here = `${window.location.pathname}${window.location.search}`;
    const target = explicitTarget || recoveredJoin || APP_HOME;
    const joinTarget =
      target === "/join" ||
      target.startsWith("/join?") ||
      target.startsWith("/join/");
    if (joinTarget) {
      if (window.location.pathname.startsWith("/join")) return;
      window.location.replace(target);
      return;
    }
    if (here === target || window.location.pathname.startsWith(`${APP_HOME}/`)) {
      return;
    }
    if (
      window.location.pathname === "/" ||
      window.location.pathname.startsWith("/sign-in") ||
      window.location.pathname.startsWith("/sign-up")
    ) {
      window.location.replace(target);
    }
  }, [isLoaded, isSignedIn, keepQuery, to]);
  return null;
}
