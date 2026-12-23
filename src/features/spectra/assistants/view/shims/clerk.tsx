import type { ReactNode } from "react";
import { openInSpectra } from "../host";
import { liveToken, viewer } from "../session";

/*
 * The person, as Spectra's pages ask Clerk for them. Their real sign-in stays
 * with Spectra: these are the short tokens the view was given (session.ts).
 */

const getToken = (options?: { skipCache?: boolean }) => liveToken(options?.skipCache);
let known: { id: string; auth: object; user: object } | null = null;
function person() {
  const now = viewer();
  // The same objects for the same person, or every reader would start again on each draw.
  if (now && known?.id !== now.accountId)
    known = {
      id: now.accountId,
      auth: { isLoaded: true, isSignedIn: true, userId: now.accountId, sessionId: "view", orgId: null, orgRole: null, getToken },
      user: { isLoaded: true, isSignedIn: true, user: { id: now.accountId, fullName: now.displayName, imageUrl: "", hasImage: false } },
    };
  return known;
}

const nobody = { isLoaded: false, isSignedIn: undefined, userId: undefined, sessionId: undefined, getToken };
export const useAuth = () => person()?.auth ?? nobody;
export const useUser = () => person()?.user ?? { isLoaded: false, isSignedIn: undefined, user: undefined };
const clerk = { signOut: () => Promise.resolve(), openUserProfile: () => openInSpectra("/profile/account"), session: null, user: null };
export const useClerk = () => clerk;
export const useSignIn = () => ({ isLoaded: false, signIn: undefined });
export const ClerkProvider = ({ children }: { children?: ReactNode }) => <>{children}</>;
export const ClerkLoaded = ClerkProvider;
export const ClerkLoading = () => null;
export const ClerkFailed = () => null;

export const isClerkAPIResponseError = () => false;
export const isClerkRuntimeError = () => false;
