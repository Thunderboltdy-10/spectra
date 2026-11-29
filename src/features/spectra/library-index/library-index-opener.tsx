"use client";

import { useEffect } from "react";
import { useConvexAuth } from "convex/react";
import { useAccountStorageReady } from "@/components/account-storage-boundary";
import { libraryIndex } from "./library-index";

/** Reads the device's Library index as soon as the account is known, so the Library's first frame has rows. */
export function LibraryIndexOpener() {
  const { isAuthenticated } = useConvexAuth();
  const ready = useAccountStorageReady();
  useEffect(() => {
    if (isAuthenticated && ready) void libraryIndex.open();
  }, [isAuthenticated, ready]);
  return null;
}
