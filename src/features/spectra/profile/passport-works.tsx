"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "../../../../convex/_generated/api";
import { presentNode } from "../artifacts/presentation";
import { objectAttrs } from "@/components/ui/spectra-targets";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { dueWords } from "../work/continue-card";
import { continueWork, openFromWork } from "../work-units/open-work";
import { useWorkUnits } from "../work-units/use-work-units";
import { cardLine, type WorkUnitRead } from "../work-units/work-unit-model";
import { passportWorks, workDays, type FinishedEntry, type FinishedTold } from "./passport-works-model";

/*
 * The passport's other leaf: every work, the ones going on first, then what
 * was finished, month by month, with a few sentences on what was done and what
 * came out of it. Those sentences are written once and Spectra remembers them;
 * works finished before that get theirs a few at a time while this is open.
 */

/** Rounds of writing in one visit; the rest come the next time. */
const ROUNDS = 3;
/** What came out of a work, before the rest is a press away on its page. */
const MADE = 4;

export function usePassportWorks() {
  const units = useWorkUnits();
  const told = useQuery(api.finishedWorks.list, useAuthedArgs({})) as { works: FinishedTold[]; untold: boolean } | undefined;
  return useMemo(() => (units && told ? { ...passportWorks(units, told.works), untold: told.untold } : undefined), [told, units]);
}

/** Has the missing sentences written, a few works at a time. */
function useTelling(untold: boolean) {
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    if (!untold) return;
    let here = true;
    void (async () => {
      setWriting(true);
      for (let round = 0; here && round < ROUNDS; round += 1) {
        const answer = await fetch("/api/spectra/works/finished", { method: "POST" })
          .then((response) => (response.ok ? (response.json() as Promise<{ told?: number }>) : null))
          .catch(() => null);
        if (!answer?.told) break;
      }
      if (here) setWriting(false);
    })();
    return () => {
      here = false;
    };
  }, [untold]);
  return writing && untold;
}

function Going({ unit }: { unit: WorkUnitRead }) {
  const due = unit.dueDay ? dueWords(unit.dueDay, unit.dueTime) : null;
  const { last, next } = cardLine(unit);
  return (
    <li {...objectAttrs("work", String(unit.workUnitId))}>
      <button type="button" className="passport-work passport-work--going" onClick={() => continueWork(String(unit.workUnitId), "overview")}>
        <span className="passport-work-title">{unit.title}</span>
        <span className="passport-work-when">{workDays(unit.createdAt, null, Date.now())}</span>
        <span className="passport-work-words">
          {due ? (
            <span className="passport-work-due" data-soon={due.soon || undefined}>
              {due.words}.{" "}
            </span>
          ) : null}
          {next ? `Next: ${next}` : last}
        </span>
      </button>
    </li>
  );
}

function Finished({ work: { unit, finishedAt, words }, writing }: { work: FinishedEntry; writing: boolean }) {
  const id = String(unit.workUnitId);
  const made = [...unit.links].sort((a, b) => Number(b.role === "draft") - Number(a.role === "draft") || b.updatedAt - a.updatedAt);
  const more = made.length - MADE;
  return (
    <li className="passport-work" {...objectAttrs("work", id)}>
      <button type="button" className="passport-work-title" onClick={() => continueWork(id, "overview")}>
        {unit.title}
      </button>
      <span className="passport-work-when">{workDays(unit.createdAt, finishedAt, Date.now())}</span>
      {words ? <p className="passport-work-words">{words}</p> : writing ? <p className="passport-work-words passport-work-words--coming">Writing down what you did</p> : null}
      {made.length ? (
        <ul className="passport-made" aria-label={`What came out of ${unit.title}`}>
          {made.slice(0, MADE).map((link) => {
            const { icon: Glyph, color } = presentNode(link.type, link.title, link.nativeFormat);
            return (
              <li key={String(link.artifactId)}>
                <button type="button" onClick={() => openFromWork(id, String(link.artifactId))}>
                  <Glyph aria-hidden size={14} style={{ color }} />
                  <span>{link.title}</span>
                </button>
              </li>
            );
          })}
          {more > 0 ? (
            <li>
              <button type="button" onClick={() => continueWork(id, "overview")}>
                {more} more
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

export function PassportWorks({ works }: { works: ReturnType<typeof usePassportWorks> }) {
  const writing = useTelling(works?.untold ?? false);
  if (!works) return <div className="passport-notes" aria-busy="true" />;
  const { going, months } = works;
  return (
    <div className="passport-notes" tabIndex={-1}>
      {going.length ? (
        <section className="passport-group" aria-label="Going on">
          <h4>
            Going on <span>{going.length}</span>
          </h4>
          <ul>
            {going.map((unit) => (
              <Going key={String(unit.workUnitId)} unit={unit} />
            ))}
          </ul>
        </section>
      ) : null}
      {months.map((month) => (
        <section key={month.key} className="passport-group" aria-label={`Finished in ${month.label}`}>
          <h4>
            Finished in {month.label} <span>{month.works.length}</span>
          </h4>
          <ul>
            {month.works.map((work) => (
              <Finished key={String(work.unit.workUnitId)} work={work} writing={writing} />
            ))}
          </ul>
        </section>
      ))}
      {!going.length && !months.length ? (
        <p className="passport-notes-empty">No works yet. A work is one thing you finish: an essay, a test, a trip. What you did in each is kept here.</p>
      ) : going.length && !months.length ? (
        <p className="passport-notes-empty">What you finish is kept here, with what came out of it.</p>
      ) : null}
    </div>
  );
}
