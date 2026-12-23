"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import type { SetWork } from "../panes/library-sets";
import { readyPart, usePartHere } from "../shell/ready-part";
import { useOpenWork } from "./open-work";

const NewWork = readyPart<{ from: { title?: string; artifacts: SetWork[] }; onClose: () => void }>(() => import("./new-work").then((module) => module.NewWork), () => null);

/** Works on every page: the New work window, and the way to the Library when one is opened from elsewhere. */
export function WorkUnitsMount() {
  const asked = useOpenWork((state) => state.asked);
  const starting = useOpenWork((state) => state.starting);
  const pathname = usePathname();
  const router = useSpectraRouter();
  const there = /^\/(library|workspace)(\/|$)/.test(pathname);
  const here = usePartHere(NewWork, starting !== null);
  useEffect(() => {
    if (asked && !there) router.push("/library");
  }, [asked, router, there]);
  return starting && here ? <NewWork from={starting} onClose={() => useOpenWork.setState({ starting: null })} /> : null;
}
