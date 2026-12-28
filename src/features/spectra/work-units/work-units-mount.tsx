"use client";

import { useEffect } from "react";
import { useMutation } from "convex/react";
import { usePathname } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { spectraBus } from "../events";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import type { SetWork } from "../panes/library-sets";
import { readyPart, usePartHere } from "../shell/ready-part";
import { useFinishes } from "./finish/finish-store";
import { useOpenWork } from "./open-work";
import { workFailure } from "./work-unit-model";

const NewWork = readyPart<{ from: { title?: string; artifacts: SetWork[] }; onClose: () => void }>(() => import("./new-work").then((module) => module.NewWork), () => null);

const FinishStage = readyPart(() => import("./finish/finish-stage").then((module) => module.FinishStage), () => null);

/** Works on every page: the New work window, and the way to the Library when one is opened from elsewhere. */
export function WorkUnitsMount() {
  const asked = useOpenWork((state) => state.asked);
  const starting = useOpenWork((state) => state.starting);
  const pathname = usePathname();
  const router = useSpectraRouter();
  const there = /^\/(library|workspace)(\/|$)/.test(pathname);
  const here = usePartHere(NewWork, starting !== null);
  const finishing = useFinishes((state) => Object.keys(state.pending).length > 0);
  const stage = usePartHere(FinishStage, finishing);
  useEffect(() => {
    if (asked && !there) router.push("/library");
  }, [asked, router, there]);
  const undoMove = useMutation(api.workChats.undoMove);
  useEffect(
    () =>
      spectraBus.on("work.chatMoved", ({ threadId, from, title }) =>
        void undoMove({ threadId: threadId as Id<"spectraThreads">, to: from as Id<"workUnits"> | null, title }).then(
          () => spectraBus.emit("threads.changed", {}),
          (error) => toast.error(workFailure(error, "That chat could not be moved back.")),
        ),
      ),
    [undoMove],
  );
  return (
    <>
      {starting && here ? <NewWork from={starting} onClose={() => useOpenWork.setState({ starting: null })} /> : null}
      {finishing && stage ? <FinishStage /> : null}
    </>
  );
}
