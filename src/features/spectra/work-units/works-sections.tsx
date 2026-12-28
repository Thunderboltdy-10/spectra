"use client";

import { useEffect, useMemo, useState } from "react";
import { SuggestionCard } from "../proposals/suggestion-card";
import { useSuggestionsAt } from "../proposals/suggestions";
import { useProposals } from "../proposals/use-proposals";
import { ShelfSection } from "../organization/shelf-fold";
import { noticeFinished, useFinishes } from "./finish/finish-store";
import { startWork } from "./open-work";
import { useWorkUnits } from "./use-work-units";
import { WorkUnitCard } from "./work-unit-card";
import { inProgress, type WorkUnitRead } from "./work-unit-model";

/** How many show before "See all". */
const SHOWN = 4;

/** The works in progress, with the ones just finished where they were: they close in front of the person, and stay until they next come. */
function useGoingOn(units: WorkUnitRead[] | undefined) {
  const pending = useFinishes((state) => state.pending);
  const kept = useFinishes((state) => state.kept);
  useEffect(() => {
    if (units) noticeFinished(units);
  }, [units]);
  return useMemo(() => inProgress(units ?? [], (id) => Boolean(pending[id] ?? kept[id])), [kept, pending, units]);
}
/** One just finished is never behind "See all". */
const firstOf = (list: readonly WorkUnitRead[], count: number) => list.filter((unit, index) => index < count || unit.status === "completed");

/** Home: what to continue, and after it what Spectra suggests, as cards like the others. Nothing there, nothing shown. */
export function HomeWorks() {
  const units = useWorkUnits();
  const suggested = useProposals();
  const [all, setAll] = useState(false);
  const active = useGoingOn(units);
  const total = active.length + suggested.length;
  if (!total) return null;
  // One place in the row is kept for a suggestion, however many works there are.
  const works = all ? active : firstOf(active, SHOWN - (suggested.length ? 1 : 0));
  const offers = all ? suggested : suggested.slice(0, Math.max(1, SHOWN - works.length));
  return (
    <section aria-labelledby="today-continue" className="today-continue">
      <div className="today-section-head">
        <h2 id="today-continue">{active.length ? "Continue work" : "Suggested"}</h2>
        {total > SHOWN ? (
          <button type="button" className="today-link" onClick={() => setAll((now) => !now)}>
            {all ? "Show fewer" : `See all ${total}`}
          </button>
        ) : null}
      </div>
      <div className="unit-desk">
        {works.map((unit) => (
          <WorkUnitCard key={unit.workUnitId} unit={unit} />
        ))}
        {offers.map((proposal) => (
          <SuggestionCard key={proposal.proposalId} proposal={proposal} />
        ))}
      </div>
    </section>
  );
}

/** The Library's works in progress, over its places; completed ones a press away. */
export function LibraryWorks() {
  const units = useWorkUnits();
  const suggested = useSuggestionsAt(null, "work");
  const [showing, setShowing] = useState<"active" | "completed">("active");
  const [all, setAll] = useState(false);
  const active = useGoingOn(units);
  if (!units) return null;
  const completed = units.filter((unit) => unit.status === "completed");
  const list = showing === "completed" && completed.length ? completed : active;
  const shown = all ? list : list === completed ? list.slice(0, SHOWN) : firstOf(list, SHOWN);
  return (
    <ShelfSection
      foldKey="library:in-progress"
      id="shelf-in-progress"
      title={list === completed ? "Completed" : "In progress"}
      count={list.length}
      extra={
        <span className="unit-shelf-extra">
          {list.length > SHOWN ? (
            <button type="button" className="today-link" onClick={() => setAll((now) => !now)}>
              {all ? "Show fewer" : "See all"}
            </button>
          ) : null}
          {completed.length ? (
            <button type="button" className="today-link" onClick={() => setShowing(list === completed ? "active" : "completed")}>
              {list === completed ? "In progress" : "Completed"}
            </button>
          ) : null}
        </span>
      }
    >
      <div className="unit-desk">
        {shown.map((unit) => (
          <WorkUnitCard key={unit.workUnitId} unit={unit} />
        ))}
        {list === completed ? null : suggested.map((proposal) => <SuggestionCard key={proposal.proposalId} proposal={proposal} />)}
        {list === completed ? null : (
          <button type="button" data-life-launch className="library-shelf-new unit-desk-new" onClick={() => startWork()}>
            New work
          </button>
        )}
      </div>
    </ShelfSection>
  );
}

/** Every work, picked from the Library's side: the ones going on, then the completed ones. */
export function AllWorks() {
  const units = useWorkUnits();
  const active = useGoingOn(units);
  if (!units) return null;
  const completed = units.filter((unit) => unit.status === "completed" && !active.includes(unit));
  return (
    <>
      <ShelfSection foldKey="works:in-progress" id="shelf-in-progress" title="In progress" count={active.length}>
        <div className="unit-desk">
          {active.map((unit) => (
            <WorkUnitCard key={unit.workUnitId} unit={unit} />
          ))}
          <button type="button" data-life-launch className="library-shelf-new unit-desk-new" onClick={() => startWork()}>
            New work
          </button>
        </div>
      </ShelfSection>
      {completed.length ? (
        <ShelfSection foldKey="works:completed" id="shelf-completed" title="Completed" count={completed.length}>
          <div className="unit-desk">
            {completed.map((unit) => (
              <WorkUnitCard key={unit.workUnitId} unit={unit} />
            ))}
          </div>
        </ShelfSection>
      ) : null}
    </>
  );
}

/** On a workspace's own page: the works in progress that use something kept there. */
export function PlaceWorks({ artifactIds, level }: { artifactIds: ReadonlySet<string>; level?: 2 | 3 }) {
  const units = useWorkUnits();
  const here = useGoingOn(units).filter((unit) => unit.links.some((link) => artifactIds.has(String(link.artifactId))));
  if (!here.length) return null;
  return (
    <ShelfSection foldKey="place:in-progress" id="shelf-in-progress" level={level} title="In progress" count={here.length}>
      <div className="unit-desk">
        {here.slice(0, SHOWN).map((unit) => (
          <WorkUnitCard key={unit.workUnitId} unit={unit} />
        ))}
      </div>
    </ShelfSection>
  );
}
