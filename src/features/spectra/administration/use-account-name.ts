"use client";

import { useEffect, useState } from "react";
import { readIdentity } from "./identity";

const RETRY_MS = 12_000;

/**
 * The account holder's name, for greetings; `null` until read or when it
 * cannot be. Not reached yet, it is asked for again until it arrives.
 */
export function useAccountName() {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void readIdentity()
        .then((identity) => live && setName(identity?.account.name ?? null))
        .catch(() => {
          if (live) retry = setTimeout(load, RETRY_MS);
        });
    load();
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, []);
  return name;
}
