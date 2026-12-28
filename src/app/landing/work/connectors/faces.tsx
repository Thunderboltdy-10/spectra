import type { CSSProperties } from "react";

/* The deck and the letters on the desk of whoever's page this is, as a program outside Spectra shows them. */

export const SlideFace = ({ of }: { of: 0 | 1 | 2 }) => (
  <div className="cn-slide" data-of-slide={of}>
    {of === 0 ? <><i /><i /><small>Biology SL, unit test revision</small><b>Cell respiration, in five slides</b></> : null}
    {of === 1 ? <><b>Why cells respire</b><p>Every cell needs ATP, all the time.</p><p>Respiration releases it from glucose, step by step.</p></> : null}
    {of === 2 ? <><b>Four stages</b><span>{[0, 1, 2, 3].map((each) => <i key={each} />)}</span></> : null}
  </div>
);

/** Words that are being written just then, one after another. */
export const Typed = ({ children }: { children: string }) => <span className="cn-typed">{children.split(" ").map((word, index) => <span key={index} style={{ "--n": index } as CSSProperties}>{word} </span>)}</span>;
