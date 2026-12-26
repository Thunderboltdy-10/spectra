import type { CSSProperties } from "react";
import { DAYS } from "./film/script";
import type { Subject } from "./film/subjects";

/*
 * What the story stands on: large sheets of card, cut like the dividers of a
 * school folder. A new one comes up for each day and its tab stays in sight
 * behind the next. The score places them (`data-plane`); the light is drawn
 * over them and the stage stands in front.
 */

/** A folder's tab, its corners flowing into the edge it stands on. */
function Tab({ words, order = 0 }: { words: string; order?: number }) {
  return (
    <span className="wk-tab" style={{ "--order": order } as CSSProperties}>
      <svg viewBox="0 0 160 44" preserveAspectRatio="none" aria-hidden>
        <path d="M0 45V44C15 44 16 34 18 24C20 9 24 0 38 0H122C136 0 140 9 142 24C144 34 145 44 160 44V45Z" />
      </svg>
      <b>{words}</b>
    </span>
  );
}

export function Backdrop({ subject }: { subject: Subject }) {
  const day = (index: number) => (
    <div key={index} className="wk-plane wk-plane-wide" data-plane={DAYS[index]!.short}>
      <Tab words={DAYS[index]!.name} order={index} />
    </div>
  );
  return (
    <div className="wk-back" data-k="back" aria-hidden>
      <div className="wk-plane wk-plane-cut" data-plane="under" />
      <div className="wk-plane wk-plane-cut" data-plane="over"><Tab words="Spectra" /></div>
      {[0, 1, 2].map(day)}
      <div className="wk-night" data-k="night" />
      {[3, 4].map(day)}
      <div className="wk-plane wk-plane-wide" data-plane="desk"><Tab words={subject.teacher} order={3.6} /></div>
      <div className="wk-plane wk-plane-wide" data-plane="shelf" />
    </div>
  );
}
