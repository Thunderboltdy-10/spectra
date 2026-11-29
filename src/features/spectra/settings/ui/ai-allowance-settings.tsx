"use client";

import { useEffect } from "react";
import { useConvexAuth } from "convex/react";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import { useQuery } from "../../data/use-kept-query";

const resetDay = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long" });

/**
 * This month's AI as a share of the allowance (06, "What the person sees"):
 * "38% used, resets on 1 December". Never dollars.
 */
export function AiAllowanceRow() {
  // Settings opens signed out too (preferences on this device); the allowance is a signed-in person's.
  const { isAuthenticated } = useConvexAuth();
  const usage = useQuery(api.aiCost.mine, isAuthenticated ? {} : "skip");
  if (!usage) return null;
  const percent = Math.round(usage.share * 100);
  const spent = usage.share >= 1;
  return (
    <div data-setting-row data-setting-meaning="This month's AI. How much of this month's AI you have used, and when it resets." className="rounded-card px-3.5 py-3 sm:px-4">
      <div className="flex items-baseline justify-between gap-4">
        <div className="text-ui font-medium text-[var(--text-primary)]">This month&apos;s AI</div>
        <div className="text-caption tabular-nums text-[var(--text-secondary)]">{percent}% used</div>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--bg-secondary)]"
        role="meter"
        aria-label="This month's AI used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span
          className={`block h-full rounded-full ${spent ? "bg-[var(--accent-gold)]" : "bg-[var(--accent-cyan)]"}`}
          style={{ width: `${Math.max(percent ? 2 : 0, percent)}%` }}
        />
      </div>
      <p className="mt-2 max-w-2xl text-micro leading-[18px] text-[var(--text-secondary)]">
        {spent ? "You've used this month's AI. " : ""}Resets on {resetDay(usage.resetsAt)}. Your own Codex or Claude Code subscription doesn&apos;t count toward it.
      </p>
    </div>
  );
}

const NOTICE_KEY = "spectra:ai-allowance-notice";

/** The one 80% warning (06, "Limits"), and the one at 100%, each shown once a month on this device. */
export function AiAllowanceNotice() {
  const { isAuthenticated } = useConvexAuth();
  const usage = useQuery(api.aiCost.mine, isAuthenticated ? {} : "skip");
  const level = !usage ? null : usage.share >= 1 ? "spent" : usage.warned ? "warned" : null;
  useEffect(() => {
    if (!usage || !level) return;
    const key = `${NOTICE_KEY}:${usage.resetsAt}:${level}`;
    try {
      if (window.localStorage.getItem(key)) return;
      window.localStorage.setItem(key, "1");
    } catch {
      return;
    }
    if (level === "spent") toast.warning("You've used this month's AI", { description: `It resets on ${resetDay(usage.resetsAt)}.` });
    else toast.info("You've used 80% of this month's AI", { description: `It resets on ${resetDay(usage.resetsAt)}.` });
  }, [usage, level]);
  return null;
}
