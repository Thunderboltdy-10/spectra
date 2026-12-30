"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { layerContainer } from "@/components/ui/layer-root";
import { HostLayer, useFocusReturn } from "@/components/ui/layer-context";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { momentWords, whenWords } from "../../../../shared/schedules";
import { threadHref } from "../chat/home-routes";
import { messageTouches, WorkTouchCards } from "../components/harness-run-parts";
import { openThreadInSide, openWorkInSide } from "../components/side-open";
import { SpectraRichContent, type CitationSource } from "../components/spectra-rich-content";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { useProvideIslandBeginning } from "../island/begins";
import { useSpectraPreferences } from "../settings/preference-store";
import { useBackCloses } from "../shell/phone";
import { clockHere } from "./open-schedule";
import { ScheduleMenu } from "./schedule-menu";
import { scheduleFailure, useMinute, useScheduleActions } from "./use-schedules";

/*
 * A schedule's result: the answer by itself on a sheet over the page, with the
 * island at its foot. What is written there goes on from this answer in an
 * ordinary thread. The last seven are one press apart.
 */

const capital = (words: string) => words[0]!.toUpperCase() + words.slice(1);

/** What it answered, with where it read it and what it made. */
function Answer({ content, metadata, onOpen }: { content: string; metadata: Record<string, unknown> | undefined; onOpen: (workId: string) => void }) {
  const sources = Array.isArray(metadata?.sources) ? (metadata.sources as CitationSource[]) : [];
  return (
    <>
      <SpectraRichContent reply content={content} streaming={false} sources={sources} className="text-body leading-7 text-[var(--text-primary)] sm:text-subhead" />
      <WorkTouchCards touches={messageTouches(metadata)} onOpen={onOpen} />
    </>
  );
}

/** What is written on the island goes on from this result, in a conversation of its own. */
function useTakeFurther(resultId: Id<"scheduleRuns"> | undefined, name: string, onClose: () => void) {
  const takeFurther = useMutation(api.schedules.takeFurther);
  const router = useSpectraRouter();
  const begin = useCallback(async () => {
    try {
      const { threadId } = await takeFurther({ runId: resultId! });
      onClose();
      if (!openThreadInSide({ _id: threadId })) router.push(threadHref(threadId));
      return { threadId, title: name };
    } catch (error) {
      toast.error(scheduleFailure(error, "That couldn't be taken further. Try again."));
      return null;
    }
  }, [name, onClose, resultId, router, takeFurther]);
  useProvideIslandBeginning(useMemo(() => (resultId ? { key: `schedule:${resultId}`, title: name, begin } : null), [begin, name, resultId]));
}

export function ScheduleResult({ id, onClose }: { id: string; onClose: () => void }) {
  const schedule = useQuery(api.schedules.get, { scheduleId: id });
  const seen = useMutation(api.schedules.seen);
  const act = useScheduleActions();
  const router = useSpectraRouter();
  const now = useMinute();
  const { preferences } = useSpectraPreferences();
  /** The result chosen; none: the newest, whichever that becomes. */
  const [chosen, setChosen] = useState<string | null>(null);
  const focusReturn = useFocusReturn();
  useBackCloses(true, onClose);

  const results = schedule?.results ?? [];
  const at = Math.max(0, results.findIndex((each) => each.id === chosen));
  const result = results[at];
  const gone = schedule === null;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);

  const resultId = result?.id;
  const opened = result?.opened;
  const fresh = schedule?.fresh;
  useEffect(() => {
    if (resultId && (!opened || fresh)) void seen({ runId: resultId }).catch(() => undefined);
  }, [fresh, opened, resultId, seen]);

  const name = schedule?.name ?? "";
  useTakeFurther(resultId, name, onClose);

  const openWork = (workId: string) => {
    onClose();
    if (!openWorkInSide(workId)) router.push(`/library/${encodeURIComponent(workId)}`);
  };

  return (
    // Not modal: the island stands over it, and is written in while it is open.
    <DialogPrimitive.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal container={layerContainer()}>
        <div aria-hidden className="spectra-veil schedule-veil fixed inset-0 z-modal bg-[var(--bg-overlay)]" data-state="open" onClick={onClose} />
        <div className="schedule-stage z-modal" data-centre={preferences.ai.islandCentre}>
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="schedule-sheet spectra-float"
            {...focusReturn}
            onEscapeKeyDown={(event) => {
              if (document.activeElement?.closest("[data-island]")) event.preventDefault();
            }}
            // The veil closes it; the island, a menu or a question over it never does.
            onInteractOutside={(event) => event.preventDefault()}
          >
            <HostLayer layer="modal">
              <header className="schedule-sheet-head">
                <div className="min-w-0 flex-1">
                  <DialogPrimitive.Title className="schedule-sheet-title">{name}</DialogPrimitive.Title>
                  <p className="schedule-sheet-when">
                    {schedule ? whenWords(schedule.when) : " "}
                    {schedule?.state === "paused" ? (
                      <>
                        {". Paused. "}
                        <button type="button" onClick={() => void act.setPaused(schedule, false)}>Resume</button>
                      </>
                    ) : null}
                  </p>
                </div>
                {schedule ? <ScheduleMenu row={schedule} className="schedule-sheet-button" onGone={onClose} /> : null}
                <DialogPrimitive.Close aria-label="Close" className="schedule-sheet-button">
                  <Icon name="close" size={16} />
                </DialogPrimitive.Close>
              </header>
              <div className="schedule-sheet-scroll spectra-thin-scrollbar" key={resultId}>
                {result ? (
                  <>
                    <div className="schedule-sheet-turn">
                      <span>{capital(momentWords(result.at, now, clockHere()))}</span>
                      {results.length > 1 ? (
                        <>
                          <button type="button" aria-label="Earlier result" disabled={at >= results.length - 1} onClick={() => setChosen(results[at + 1]!.id)}>
                            <Icon name="chevronLeft" size={15} />
                          </button>
                          <button type="button" aria-label="Later result" disabled={at === 0} onClick={() => setChosen(results[at - 1]!.id)}>
                            <Icon name="chevronRight" size={15} />
                          </button>
                        </>
                      ) : null}
                      {schedule?.running ? <span className="schedule-sheet-running"><WorkingMark /> Running now</span> : null}
                    </div>
                    <Answer content={result.content} metadata={result.metadata} onOpen={openWork} />
                  </>
                ) : schedule ? (
                  <p className="schedule-sheet-none">{schedule.running ? "Its first result is on the way." : "Nothing here yet."}</p>
                ) : null}
              </div>
            </HostLayer>
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
