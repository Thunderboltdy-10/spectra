"use client";

import { useContext, useEffect, useState } from "react";
import { syncRetryDelayMs } from "../../../../shared/sync-retry-policy";
import { ShowcaseName } from "../showcase/showcase-time";
import { readIdentity } from "./identity";

/** Soon at first, then up to five minutes apart: every open tab asks. */
const retryIn = (tries: number) => syncRetryDelayMs(tries, "identity", 5 * 60_000, 12_000);

const NOBODY = { accountId: null, name: null };

/**
 * The account holder's name, for greetings; `null` until read or when it
 * cannot be. Not reached yet, it is asked for again until it arrives.
 */
export function useAccountName() {
  return useAccountHolder().name;
}

/** The same, with the account itself. */
export function useAccountHolder() {
  const story = useContext(ShowcaseName);
  const [holder, setHolder] = useState<{ accountId: string | null; name: string | null }>(NOBODY);
  useEffect(() => {
    let live = true;
    let tries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void readIdentity()
        .then((identity) => live && setHolder(identity ? { accountId: identity.account.accountId, name: identity.account.name } : NOBODY))
        .catch(() => {
          if (live) retry = setTimeout(load, retryIn(++tries));
        });
    load();
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, []);
  return story ? { ...holder, name: story } : holder;
}
