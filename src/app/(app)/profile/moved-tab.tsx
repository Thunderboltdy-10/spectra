"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";

/* Old tab addresses (`?tab=analytics`) land on their sub-pages (01, "Old addresses"). */
const OLD_TABS: Record<string, string> = { analytics: "/profile/activity", connections: "/connections/accounts", account: "/profile/account" };

export function MovedTab({ children }: { children: ReactNode }) {
  const router = useRouter();
  const moved = OLD_TABS[useSearchParams().get("tab") ?? ""];
  useEffect(() => {
    if (moved) router.replace(moved);
  }, [moved, router]);
  return moved ? null : children;
}
