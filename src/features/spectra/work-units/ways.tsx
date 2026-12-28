"use client";

import { useMemo, type ReactNode } from "react";
import { presentNode } from "../artifacts/presentation";
import { SuggestionRow } from "../components/suggestion-row";
import { dueWords } from "../work/continue-card";
import { continueWork, openFromWork } from "./open-work";
import { useWorkChat } from "./use-work-chat";
import { useWorkUnitActions } from "./use-work-units";
import { waysOn, type WorkUnitRead, type WorkWay } from "./work-unit-model";

/** Goes on with a work: its own page opens in the Library, with what comes next beside it, at its place, and what stood there before. */
export const goOn = (unit: Pick<WorkUnitRead, "workUnitId">) => continueWork(String(unit.workUnitId));

/** The ways to go on with a work, and what taking one does, the same wherever they are shown. */
export function useWays(unit: WorkUnitRead) {
  const { edit } = useWorkUnitActions();
  const chat = useWorkChat();
  const ways = useMemo(() => waysOn(unit, unit.dueDay ? (dueWords(unit.dueDay, unit.dueTime)?.days ?? null) : null), [unit]);
  const id = String(unit.workUnitId);
  const take = async (way: WorkWay) => {
    switch (way.kind) {
      case "next":
        return goOn(unit);
      case "option": {
        const option = unit.options.find((each) => each.text === way.text);
        // It becomes the next step, so the work says what they are doing now.
        if (option && (await edit(id, [{ kind: "choose_option", text: way.text }]))) goOn(unit);
        return;
      }
      case "open":
        return openFromWork(id, way.artifactId);
      case "ask":
        return void chat.ask(id, way.prompt);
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
