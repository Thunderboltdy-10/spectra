"use client";

import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { Button } from "@/components/ui/button";
import { useAuthedArgs } from "@/features/spectra/data/use-authed-args";
import { api } from "../../../../convex/_generated/api";
import { ContinueCard } from "./continue-card";
import { revealPlace } from "./place";

/**
 * Where the first experiment shows in Spectra: the synthetic work units, on
 * the same card ChatGPT and Claude draw, and which assistants are connected.
 */
export function WorkLab() {
  const router = useRouter();
  const units = useQuery(api.workUnits.list, useAuthedArgs({}));
  const grants = useQuery(api.assistantGrants.list, useAuthedArgs({}));
  const revoke = useMutation(api.assistantGrants.revoke);
  const shown = units?.filter((unit) => unit.fixture);
  return (
    <main className="mx-auto w-full max-w-[720px] px-6 py-14">
      <h1 className="font-display text-title font-medium text-[var(--text-primary)]">Continue</h1>
      <p className="mt-1 text-caption text-[var(--text-tertiary)]">Test work for the ChatGPT and Claude trial. The documents are real; the work is made up.</p>
      <div className="continue-list mt-6">
        {shown?.map((unit) => {
          const artifactId = unit.next?.artifactId ?? unit.links[0]?.artifactId;
          return (
            <ContinueCard
              key={unit.workUnitId}
              card={{
                workUnitId: unit.workUnitId,
                title: unit.title,
                message: unit.cardMessage,
                status: unit.status,
                canOpen: Boolean(artifactId),
                ...(unit.dueDay ? { dueDay: unit.dueDay } : {}),
                ...(unit.next ? { next: unit.next.text } : {}),
              }}
              onContinue={() => {
                if (!artifactId) return;
                router.push(`/library/${encodeURIComponent(artifactId)}`);
                if (unit.next?.anchor) revealPlace(unit.next.anchor);
              }}
            />
          );
        })}
        {shown && !shown.length ? <p className="text-ui text-[var(--text-secondary)]">No test work on this account yet. Run scripts/local/work-fixtures.ts.</p> : null}
      </div>
      <h2 className="mt-12 font-display text-subhead font-medium text-[var(--text-primary)]">Connected assistants</h2>
      <ul className="mt-2">
        {grants?.map((grant) => (
          <li key={grant.grantId} className="flex min-h-11 items-center gap-3 text-ui">
            <span className="min-w-0 flex-1 truncate">
              {grant.assistantName}
              <span className="ml-2 text-caption text-[var(--text-tertiary)]">
                {grant.canEdit ? "Can edit" : "Can only read"}, since{" "}
                {new Date(grant.createdAt).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
              </span>
            </span>
            <Button variant="ghost" onClick={() => void revoke({ grantId: grant.grantId })}>
              Disconnect
            </Button>
          </li>
        ))}
        {grants && !grants.length ? <li className="text-caption text-[var(--text-secondary)]">None. Add Spectra in ChatGPT or Claude to connect one.</li> : null}
      </ul>
    </main>
  );
}
