"use client";

import { useClerk } from "@clerk/nextjs";
import { useCallback } from "react";
import { toast } from "@/components/ui/toast";
import { leaveFor } from "@/features/spectra/data/leave-guard";

/**
 * Signs out and reads the next page afresh. Going there inside the app would keep what was open or still
 * under way for the account: files on their way in, a picture on the whole window, words about either.
 */
export function useSignOut() {
  const { signOut } = useClerk();
  return useCallback(async (to: string) => {
    await signOut(() => {
      toast.forget();
      leaveFor(to);
    });
  }, [signOut]);
}
