"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useConvex } from "convex/react";
import { Icon } from "@/components/icons/icon";
import type { IconName } from "@/components/icons/glyphs";
import { api } from "../../../../convex/_generated/api";
import { planLines, type AddPlanItem, type PlanLine } from "../../../../shared/add-plan";
import { planOneDrive } from "../connectors/cloud-links";
import type { Place } from "./add-sheet";

/*
 * What the Add sheet works out while things are being ticked, before Copy or
 * Sync is pressed (docs/workspace/02-sync.md, "Before you add"): where each belongs,
 * and whether any of it is already here, inside something that syncs, or
 * around it. Asked once for each thing and kept while the sheet is open; no
 * answer, or a slow one, never holds a button back, because the sync sorts all of
 * this out by itself in any order. This only says it first.
 */

/** One ticked thing, as the plan and the place finder need it. */
export type PickedItem = {
  id: string;
  name: string;
  folder?: boolean;
  /** Where it is kept, "Documents/IBDP1": its folders often say the subject its name doesn't. */
  path?: string;
  /** Its account and its id there, for something a connected account holds. */
  from?: { provider: "microsoft" | "google" | "notion"; connectionId: string; externalId: string };
};

const NOTHING: readonly PickedItem[] = [];
/** Long enough that ticking five things in a row asks once. */
const SETTLE_MS = 220;

/**
 * Asks about each thing the first time it is ticked, all the new ones
 * together, and keeps what came back for the life of the sheet.
 */
function useAsked<Answer>(items: readonly PickedItem[], ask: (items: PickedItem[]) => Promise<Map<string, Answer>>) {
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(new Map());
  const asked = useRef(new Set<string>());
  const asking = useRef(ask);
  useEffect(() => {
    asking.current = ask;
  });
  useEffect(() => {
    const fresh = items.filter((item) => !asked.current.has(item.id));
    if (!fresh.length) return;
    const timer = setTimeout(() => {
      for (const item of fresh) asked.current.add(item.id);
      asking.current(fresh).then(
        (found) => found.size && setAnswers((current) => new Map([...current, ...found])),
        // Asked again if it is ticked again; until then the sheet says nothing about it.
        () => fresh.forEach((item) => asked.current.delete(item.id)),
      );
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [items]);
  return answers;
}

/** What adding these comes to, in a few lines, and the ones there is nothing to do for. */
export function useAddPlan(items: readonly PickedItem[] = NOTHING) {
  const convex = useConvex();
  const kept = useMemo(() => items.filter((item) => item.from), [items]);
  const answers = useAsked<AddPlanItem>(kept, async (fresh) => {
    const byAccount = new Map<string, PickedItem[]>();
    for (const item of fresh) byAccount.set(item.from!.connectionId, [...(byAccount.get(item.from!.connectionId) ?? []), item]);
    const found = await Promise.all([...byAccount].map(async ([connectionId, own]) => {
      const answer = own[0]!.from!.provider === "microsoft"
        // Where a OneDrive folder is in its drive is only known there: what a computer syncs is recognised by it.
        ? await planOneDrive(connectionId, own.map((item) => item.from!.externalId))
        : await convex.query(api.addPlan.look, { connectionId, items: own.map((item) => ({ externalId: item.from!.externalId, name: item.name, folder: Boolean(item.folder) })) });
      return answer.flatMap((plan) => own.filter((item) => item.from!.externalId === plan.externalId).map((item) => [item.id, plan] as const));
    }));
    return new Map(found.flat());
  });
  return useMemo(() => {
    const plans = kept.flatMap((item) => (answers.has(item.id) ? [{ id: item.id, plan: answers.get(item.id)! }] : []));
    return {
      lines: planLines(plans.map(({ plan }) => plan)),
      /** Already here and in step: Sync leaves them alone. */
      skip: new Set(plans.filter(({ plan }) => plan.state === "here").map(({ id }) => id)) as ReadonlySet<string>,
      /** Ones whose place is settled already, because they join a folder that is here: where that folder is. */
      settled: new Map(plans.flatMap(({ id, plan }) => (plan.state === "joins" || plan.state === "inside" ? [[id, { nodeId: plan.at.placeId ?? null, name: plan.at.place ?? "your Library" } satisfies Place]] : []))) as ReadonlyMap<string, Place>,
    };
  }, [answers, kept]);
}

export type GuessedPlace = Place & { like?: string };

/** Where each ticked thing belongs, by its words or by what it goes with; one nothing says is left out. `syncs`: what can sync isn't put inside a folder that syncs another way (convex/placement.ts). */
export function useGuessedPlaces(items: readonly PickedItem[] = NOTHING, wanted: boolean, syncs: boolean) {
  const convex = useConvex();
  return useAsked<GuessedPlace>(wanted ? items : NOTHING, async (fresh) => {
    const guesses = await convex.action(api.placement.guess, { items: fresh.slice(0, 40).map((item) => ({ name: item.name, ...(item.path ? { path: item.path } : {}), ...(syncs ? { syncs } : {}) })) });
    return new Map(guesses.flatMap((guess, index) => (guess ? [[fresh[index]!.id, guess] as const] : [])));
  });
}

/** The places a pick goes to, each with what goes there, biggest first. */
export function placesOf(items: readonly PickedItem[], placeFor: (id: string) => Place) {
  const groups = new Map<string, { place: Place; names: string[] }>();
  for (const item of items) {
    const place = placeFor(item.id);
    const key = place.nodeId ?? "";
    const group = groups.get(key) ?? { place, names: [] };
    group.names.push(item.name);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.names.length - a.names.length);
}

const MARK: Record<PlanLine["kind"], IconName> = { here: "check", join: "link", around: "folderTree", place: "folder" };

/** The step before Copy or Sync: what will happen, said only when there is something to say. */
export function PlanStrip({ lines, onOpen }: { lines: readonly PlanLine[]; onOpen?: (target: NonNullable<PlanLine["open"]>) => void }) {
  if (!lines.length) return null;
  return (
    <ul className="add-plan" aria-label="What this will do" aria-live="polite">
      {lines.map((line) => (
        <li key={line.key} className="add-plan-line" data-kind={line.kind}>
          <Icon name={MARK[line.kind]} size={15} className="add-plan-mark" />
          <p className="add-plan-words">
            {line.text}
            {line.more ? <span> {line.more}</span> : null}
          </p>
          {line.open && onOpen ? (
            <button type="button" className="add-plan-open" onClick={() => onOpen(line.open!)}>
              Show
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
