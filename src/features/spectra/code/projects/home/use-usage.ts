"use client";

import { useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../../../../../convex/_generated/api";
import { computerHours, HOUR, type UsageHour } from "../../../../../../shared/code-usage";
import { priceKey } from "../../../../../../shared/ai-price";
import { useAuthedArgs } from "../../../data/use-authed-args";
import { useSideQuery } from "../../../data/use-kept-query";
import { askCode, CodeAway } from "../protocol";

/*
 * What the usage on the Code page is drawn from: what Spectra counted for Code
 * in the account (all of Spectra is on Your activity), and beside it what this
 * computer counted, which stays on it.
 */

const DAY = 24 * HOUR;
const READING_MS = 1_500;
const RESTING_MS = 3 * 60_000;
const NONE: readonly UsageHour[] = [];

export type ComputerUsage = {
  /** Null until this computer has said, or where it can't. */
  on: boolean | null;
  /** From nothing (0) to all of it (1), while it is being read. */
  reading: number | null;
  hours: readonly UsageHour[];
  turn: (on: boolean) => Promise<void>;
};

function useComputerUsage(here: boolean, computer: string | null): ComputerUsage {
  const [found, setFound] = useState<Omit<ComputerUsage, "turn">>({ on: null, reading: null, hours: NONE });
  const [again, setAgain] = useState(0);
  const read = useCallback(async (on?: boolean) => {
    const said = await askCode("computer-usage", on === undefined ? {} : { on }, { computer });
    const reading = said.reading ? (said.reading.all ? said.reading.done / said.reading.all : 0) : null;
    setFound({ on: said.on, reading, hours: said.hours ? computerHours(said.hours) : NONE });
    return reading !== null;
  }, [computer]);
  useEffect(() => {
    if (!here && !computer) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const next = async () => {
      const working = document.visibilityState === "visible" ? await read().catch((error: unknown) => (error instanceof CodeAway ? false : null)) : false;
      // An older Spectra for desktop can't count this: it isn't asked again.
      if (live && working !== null) timer = setTimeout(() => void next(), working ? READING_MS : RESTING_MS);
    };
    void next();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [again, computer, here, read]);
  const turn = useCallback(async (on: boolean) => {
    await read(on);
    setAgain((times) => times + 1);
  }, [read]);
  return { ...found, turn };
}

/** `elsewhere`: another computer that is looked at in place of this one. */
export function useUsage(here: boolean, elsewhere: string | null = null) {
  // Read from whole days, so the question stays the same while the page is open.
  const [since] = useState(() => Math.floor((Date.now() - 91 * DAY) / DAY) * DAY);
  const mine = useSideQuery(api.aiUsage.mine, useAuthedArgs({ since }));
  const computer = useComputerUsage(here, here ? null : elsewhere);
  const hours = useMemo(() => [...(mine ?? NONE).filter((row) => row.project || row.part === "code"), ...computer.hours], [mine, computer.hours]);
  const models = useMemo(() => [...new Set(hours.map((row) => priceKey(row.model)))].sort(), [hours]);
  const prices = useSideQuery(api.aiUsage.prices, useAuthedArgs(models.length ? { models } : "skip"));
  const want = useMutation(api.aiUsage.wantPrices);
  // Only once a visit: a model nobody has a price for isn't asked about over and over.
  const missing = prices ? models.filter((model) => !prices[model]).join(" ") : "";
  useEffect(() => {
    if (missing) void want({ models: missing.split(" ") }).catch(() => undefined);
  }, [missing, want]);
  return { hours, prices: prices ?? {}, ready: mine !== undefined, computer };
}
