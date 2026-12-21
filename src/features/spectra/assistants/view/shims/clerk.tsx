import type { ReactNode } from "react";

/** Nobody is signed in to Clerk inside the view; it has its own short session. */
const signedOut = { isLoaded: true, isSignedIn: false, userId: null, getToken: () => Promise.resolve(null) };
export const useAuth = () => signedOut;
export const useUser = () => ({ isLoaded: true, isSignedIn: false, user: null });
export const useClerk = () => ({ signOut: () => Promise.resolve(), session: null, user: null });
export const useSession = () => ({ isLoaded: true, isSignedIn: false, session: null });
export const useSignIn = () => ({ isLoaded: false, signIn: undefined });
export const ClerkProvider = ({ children }: { children?: ReactNode }) => <>{children}</>;
export const ClerkLoaded = ClerkProvider;
export const ClerkLoading = () => null;
export const ClerkFailed = () => null;
