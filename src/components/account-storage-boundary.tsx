"use client";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@clerk/nextjs";
import { useConvexAuth } from "convex/react";
import { useAccountSession } from "@/features/spectra/data/shared-queries";
import { accountScopeOf, bindAccountStorageScope, keptAccountScope, retireAccountStorageRequests } from "@/lib/account-storage";

const AccountStorageReady = createContext(true);
export function useAccountStorageReady() {
  return useContext(AccountStorageReady);
}

/** Prepare persisted references before AppShell can mount its restoring readers. */
export function AccountStorageBoundary({ children }: { children: ReactNode }) {
  const { isLoaded, userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const session = useAccountSession();
  const account = session === undefined ? undefined : (session?.account ?? null);
  const owner = isLoaded
    ? JSON.stringify([process.env.NEXT_PUBLIC_CONVEX_URL, userId ?? null])
    : null;
  const scope =
    isLoaded && (!userId || (isAuthenticated && account !== undefined))
      ? accountScopeOf(userId ?? null, account?.accountId ?? null)
      : null;
  const [prepared, setPrepared] = useState<{
    owner: string;
    scope: string;
  } | null>(null);
  useLayoutEffect(() => () => retireAccountStorageRequests(), [owner]);
  useLayoutEffect(() => {
    if (owner === null) return;
    /* The same sign-in opened the same account here last time: its pages are
       drawn at once, and the server's answer, half a second later, only
       confirms it. Another answer clears what was kept and starts again. */
    const known = scope ?? (userId ? keptAccountScope(userId) : null);
    if (known === null) return;
    bindAccountStorageScope(known);
    setPrepared((now) => (now?.owner === owner && now.scope === known ? now : { owner, scope: known }));
  }, [owner, scope, userId]);
  // Token refresh can temporarily suspend the backend identity query. Keep
  // the prepared shell only while Clerk and the deployment identify its owner.
  return (
    <AccountStorageReady.Provider
      value={
        owner !== null &&
        prepared?.owner === owner &&
        (scope === null || scope === prepared.scope)
      }
    >
      {children}
    </AccountStorageReady.Provider>
  );
}
