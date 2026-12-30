"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";

/** Under a week with nothing in it, on Home from its first day: how the calendar they already use gets here. Nothing once one is connected. */
export function ConnectCalendar() {
  const accounts = useQuery(api.cloudConnections.mine, useAuthedArgs({}, "account"));
  if (!accounts || accounts.some((account) => account.state === "active" && account.abilities.calendar === "on")) return null;
  return (
    <p className="today-week-connect">
      Your lessons and plans show here.
      <Link href="/connections" prefetch={false}>
        Connect your calendar
      </Link>
    </p>
  );
}
