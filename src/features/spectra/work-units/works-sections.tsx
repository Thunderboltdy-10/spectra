"use client";

import { useState } from "react";
import { ShelfSection } from "../organization/shelf-fold";
import { startWork } from "./open-work";
import { useWorkUnits } from "./use-work-units";
import { WorkUnitCard } from "./work-unit-card";
import { inProgress } from "./work-unit-model";

/** How many show before "See all". */
const SHOWN = 4;

/** Home: what to continue. Nothing there, nothing shown. */
export function HomeWorks() {
  const units = useWorkUnits();
  const [all, setAll] = useState(false);
  const active = inProgress(units ?? []);
  if (!active.length) return null;
  return (
    <section aria-labelledby="today-continue" className="today-continue">
      <div className="today-section-head">
        <h2 id="today-continue">Continue</h2>
        {active.length > SHOWN ? (
          <button type="button" className="today-link" onClick={() => setAll((now) => !now)}>
            {all ? "Show fewer" : `See all ${active.length}`}
          </button>
        ) : null}
      </div>
      <div className="unit-desk">
        {(all ? active : active.slice(0, SHOWN)).map((unit) => (
          <WorkUnitCard key={unit.workUnitId} unit={unit} />
        ))}
      </div>
    </section>
  );
}

/** The Library's works in progress, over its places; completed ones a press away. */
export function LibraryWorks() {
  const units = useWorkUnits();
  const [showing, setShowing] = useState<"active" | "completed">("active");
  const [all, setAll] = useState(false);
  if (!units) return null;
  const active = inProgress(units);
  const completed = units.filter((unit) => unit.status === "completed");
  const list = showing === "completed" && completed.length ? completed : active;
  const shown = all ? list : list.slice(0, SHOWN);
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
  if (!units) return null;
  const active = inProgress(units);
  const completed = units.filter((unit) => unit.status === "completed");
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
  const here = inProgress(units ?? []).filter((unit) => unit.links.some((link) => artifactIds.has(String(link.artifactId))));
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
