"use client";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { useWorkUnitActions } from "./use-work-units";

/*
 * Works taken away, in Trash above what was deleted (docs/product/WORK.md,
 * "Finished or removed"): each with the day it goes, its conversations with
 * it. Their artifacts were never in Trash, so they aren't listed here.
 */

export type RemovedWork = FunctionReturnType<typeof api.workUnits.removed>[number];

export const useRemovedWorks = (on: boolean) => useQuery(api.workUnits.removed, useAuthedArgs(on ? {} : "skip"));

export const goesOn = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

export function RemovedWorks({ works }: { works: readonly RemovedWork[] }) {
  const { bringBack } = useWorkUnitActions();
  if (!works.length) return null;
  return (
    <section className="removed-works" aria-label="Removed works">
      <p>You can restore a removed work until the day it goes. Its main chat and artifacts stay either way.</p>
      <ul>
        {works.map((work) => (
          <li key={work.workUnitId}>
            <Icon name="work" size={18} />
            <span className="removed-works-name">{work.title}</span>
            <span className="removed-works-when">Goes on {goesOn(work.goesAt)}</span>
            <Button size="sm" variant="secondary" onClick={() => void bringBack({ id: String(work.workUnitId), title: work.title })}>
              Restore
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
