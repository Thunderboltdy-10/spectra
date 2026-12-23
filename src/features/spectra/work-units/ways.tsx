"use client";

import { useMemo, type ReactNode } from "react";
import { presentNode } from "../artifacts/presentation";
import { SuggestionRow } from "../components/suggestion-row";
import { spectraBus } from "../events";
import { dueWords } from "../work/continue-card";
import { revealPlace } from "../work/place";
import { continueWork, openFromWork } from "./open-work";
import { restoreSide } from "./use-arrangement";
import { useWorkUnitActions } from "./use-work-units";
import { resumeOf, waysOn, type WorkUnitRead, type WorkWay } from "./work-unit-model";

/** Goes on with a work without leaving the page: what comes next opens beside it, at its place, with the threads that were there. */
export function goOn(unit: WorkUnitRead) {
  const id = String(unit.workUnitId);
  const resume = resumeOf(unit);
  if (!resume.front) return continueWork(id, "overview");
  restoreSide(resume.side.filter((tab) => tab.kind === "thread"));
  openFromWork(id, resume.front);
  if (resume.reveal) revealPlace(resume.reveal);
}

/** The ways to go on with a work, and what taking one does, the same wherever they are shown. */
export function useWays(unit: WorkUnitRead) {
  const { edit } = useWorkUnitActions();
  const ways = useMemo(() => waysOn(unit, unit.dueDay ? (dueWords(unit.dueDay)?.days ?? null) : null), [unit]);
  const id = String(unit.workUnitId);
  const take = async (way: WorkWay) => {
    switch (way.kind) {
      case "next":
        return goOn(unit);
      case "option": {
        const option = unit.options.find((each) => each.text === way.text);
        // It becomes the next step, so the work says what they are doing now.
        if (option && (await edit(id, [{ kind: "choose_option", text: way.text }]))) goOn({ ...unit, next: option });
        return;
      }
      case "open":
        return openFromWork(id, way.artifactId);
      case "ask":
        return spectraBus.emit("island.compose", { fresh: true, text: way.prompt });
    }
  };
  return { ways, take };
}

/** A work's ways on, drawn as Home draws its suggestions; `small` where only their titles fit. */
export function Ways({ unit, small = false, next, onTaken }: { unit: WorkUnitRead; small?: boolean; /** The next step, typed over in place, on the work's own page. */ next?: ReactNode; onTaken?: () => void }) {
  const { ways, take } = useWays(unit);
  if (!ways.length) return null;
  return (
    <ul className="suggestion-rows" data-small={small || undefined}>
      {ways.map((way) => (
        <SuggestionRow
          key={way.key}
          look={presentNode(way.type)}
          title={way.kind === "next" && unit.next && next ? next : way.title}
          named={way.title}
          why={way.why}
          action={way.action}
          small={small}
          onPress={() => {
            onTaken?.();
            void take(way);
          }}
        />
      ))}
    </ul>
  );
}
