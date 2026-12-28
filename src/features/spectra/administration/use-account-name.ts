"use client";

import { useContext, useEffect, useState } from "react";
import { syncRetryDelayMs } from "../../../../shared/sync-retry-policy";
import { ShowcaseName } from "../showcase/showcase-time";
import { readIdentity } from "./identity";

/** Soon at first, then up to five minutes apart: every open tab asks. */
const retryIn = (tries: number) => syncRetryDelayMs(tries, "identity", 5 * 60_000, 12_000);

/**
 * The account holder's name, for greetings; `null` until read or when it
 * cannot be. Not reached yet, it is asked for again until it arrives.
 */
export function useAccountName() {
  const story = useContext(ShowcaseName);
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let tries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void readIdentity()
        .then((identity) => live && setName(identity?.account.name ?? null))
        .catch(() => {
          if (live) retry = setTimeout(load, retryIn(++tries));
        });
    load();
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, []);
  return story ?? name;
}
