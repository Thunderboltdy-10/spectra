"use client";

import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { AccountSettings } from "./account-row";
import type { AccountOverview } from "./model";

/** An account kept beside (a side tab saved before accounts lost their page): the same settings as its row. */
export function SideAccount({ connectionId, onClose }: { connectionId: string; onClose: () => void }) {
  const overview = useQuery(api.cloudConnections.overview, {}) as { connections: AccountOverview[] } | undefined;
  const account = overview?.connections.find((entry) => entry._id === connectionId);
  if (overview === undefined) return <div className="h-40 animate-pulse rounded-surface bg-[var(--bg-secondary)]" data-life-ghost aria-hidden />;
  if (!account) return <p className="p-4 text-ui text-[var(--text-secondary)]">This account isn&apos;t connected anymore.</p>;
  return <AccountSettings account={account} onGone={onClose} />;
}
