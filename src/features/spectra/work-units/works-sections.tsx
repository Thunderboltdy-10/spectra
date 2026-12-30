"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SuggestionCard } from "../proposals/suggestion-card";
import { useSuggestionsAt } from "../proposals/suggestions";
import { useProposals } from "../proposals/use-proposals";
import { ShelfSection } from "../organization/shelf-fold";
import { useFinishes } from "./finish/finish-store";
import { startWork } from "./open-work";
import { useShelvedWorks } from "./use-shelved-works";
import { useWorkUnits } from "./use-work-units";
import { WorkUnitCard } from "./work-unit-card";
import type { WorkUnitRead } from "./work-unit-model";

/** How many show before "See all". */
const SHOWN = 4;

/** One that closes in front of the person, or just has, is never behind "See all". */
function useFirstOf(list: readonly WorkUnitRead[], count: number) {
  const waiting = useFinishes((state) => state.pending);
  const seen = useFinishes((state) => state.kept);
  return list.filter((unit, index) => index < count || (unit.status === "completed" && (waiting[String(unit.workUnitId)] ?? seen[String(unit.workUnitId)])));
}
const active = (list: readonly WorkUnitRead[]) => list.filter((unit) => unit.status === "active").length;

/** The cards. One that changes place, as a finished one does once it has closed, glides there. */
function Desk({ works, children }: { works: readonly WorkUnitRead[]; children?: ReactNode }) {
  const desk = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<string, { left: number; top: number }>());
  const order = works.map((unit) => String(unit.workUnitId)).join();
  useLayoutEffect(() => {
    const before = places.current;
    const now = new Map<string, { left: number; top: number }>();
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    for (const card of desk.current?.querySelectorAll<HTMLElement>(":scope > [data-work-unit-drop]") ?? []) {
      const place = { left: card.offsetLeft, top: card.offsetTop };
      const from = before.get(card.dataset.workUnitDrop!);
      now.set(card.dataset.workUnitDrop!, place);
      if (from && !still && (from.left !== place.left || from.top !== place.top)) card.animate?.({ translate: [`${from.left - place.left}px ${from.top - place.top}px`, "0px 0px"] }, { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
    places.current = now;
  }, [order]);
  return (
    <div ref={desk} className="unit-desk">
      {works.map((unit) => (
        <WorkUnitCard key={unit.workUnitId} unit={unit} />
      ))}
      {children}
    </div>
  );
}

const NewWork = () => (
  <button type="button" data-life-launch className="library-shelf-new unit-desk-new" onClick={() => startWork()}>
    New work
  </button>
);

/** Finished more than three days ago: under the others, and folded each time one comes. */
function Completed({ works }: { works: readonly WorkUnitRead[] }) {
  if (!works.length) return null;
  return (
    <ShelfSection foldKey="works:completed" id="shelf-completed" className="unit-shelf-completed" level={3} title="Work completed" count={works.length}>
      <Desk works={works} />
    </ShelfSection>
  );
}

/** Home: what to continue, and after it what Spectra suggests, as cards like the others. Nothing there, nothing shown. */
export function HomeWorks() {
  const units = useWorkUnits();
  const suggested = useProposals();
  const [all, setAll] = useState(false);
  const { going } = useShelvedWorks(units);
  // One place in the row is kept for a suggestion, however many works there are.
  const first = useFirstOf(going, SHOWN - (suggested.length ? 1 : 0));
  const total = going.length + suggested.length;
  if (!total) return null;
  const works = all ? going : first;
  const offers = all ? suggested : suggested.slice(0, Math.max(1, SHOWN - works.length));
  return (
    <section aria-labelledby="today-continue" className="today-continue">
      <div className="today-section-head">
        <h2 id="today-continue">{active(going) ? "Continue work" : going.length ? "Just finished" : "Suggested"}</h2>
        {total > SHOWN ? (
          <button type="button" className="today-link" onClick={() => setAll((now) => !now)}>
            {all ? "Show fewer" : `See all ${total}`}
          </button>
        ) : null}
      </div>
      <Desk works={works}>
        {offers.map((proposal) => (
          <SuggestionCard key={proposal.proposalId} proposal={proposal} />
        ))}
      </Desk>
    </section>
  );
}

/** A first set-up is answered on Home: with Home's works hidden, it still stands there by itself until it is. */
export function HomeSetUp() {
  const offers = useProposals().filter((proposal) => proposal.setUp);
  if (!offers.length) return null;
  return (
    <section aria-labelledby="today-setup" className="today-continue">
      <div className="today-section-head">
        <h2 id="today-setup">Suggested</h2>
      </div>
      <Desk works={[]}>
        {offers.map((proposal) => (
          <SuggestionCard key={proposal.proposalId} proposal={proposal} />
        ))}
      </Desk>
    </section>
  );
}

/** The Library's works, over its places. */
export function LibraryWorks() {
  const units = useWorkUnits();
  const suggested = useSuggestionsAt(null, "work");
  const [all, setAll] = useState(false);
  const { going, completed } = useShelvedWorks(units);
  const first = useFirstOf(going, SHOWN);
  if (!units) return null;
  return (
    <ShelfSection
      foldKey="library:in-progress"
      id="shelf-in-progress"
      title="In progress"
      count={active(going)}
      extra={
        going.length > SHOWN ? (
          <button type="button" className="today-link" onClick={() => setAll((now) => !now)}>
            {all ? "Show fewer" : "See all"}
          </button>
        ) : null
      }
    >
      <Desk works={all ? going : first}>
        {suggested.map((proposal) => (
          <SuggestionCard key={proposal.proposalId} proposal={proposal} />
        ))}
        <NewWork />
      </Desk>
      <Completed works={completed} />
    </ShelfSection>
  );
}

/** Every work, picked from the Library's side: the ones going on, then the completed ones. */
export function AllWorks() {
  const units = useWorkUnits();
  const { going, completed } = useShelvedWorks(units);
  if (!units) return null;
  return (
    <ShelfSection foldKey="works:in-progress" id="shelf-in-progress" title="In progress" count={active(going)}>
      <Desk works={going}>
        <NewWork />
      </Desk>
      <Completed works={completed} />
    </ShelfSection>
  );
}

/** On a workspace's own page: the works in progress that use something kept there. */
export function PlaceWorks({ artifactIds, level }: { artifactIds: ReadonlySet<string>; level?: 2 | 3 }) {
  const units = useWorkUnits();
  const here = useShelvedWorks(units).going.filter((unit) => unit.links.some((link) => artifactIds.has(String(link.artifactId))));
  if (!here.length) return null;
  return (
    <ShelfSection foldKey="place:in-progress" id="shelf-in-progress" level={level} title="In progress" count={active(here)}>
      <Desk works={here.slice(0, SHOWN)} />
    </ShelfSection>
  );
}
