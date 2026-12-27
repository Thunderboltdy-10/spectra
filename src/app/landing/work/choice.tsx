"use client";

import type { CSSProperties, ReactNode } from "react";

/* A choice of what the page shows, one of a few: small, and always in the same shape. */

export function Choice<Id extends string>({ label, of, at, onPick, hideLabel = false, className }: { label: string; of: readonly { id: Id; name: string; mark?: ReactNode }[]; at: Id; onPick: (id: Id) => void; hideLabel?: boolean; className?: string }) {
  return (
    <div className={className ? `wk-choice ${className}` : "wk-choice"} role="radiogroup" aria-label={label} style={{ "--at": of.findIndex(({ id }) => id === at), "--of": of.length } as CSSProperties}>
      {hideLabel ? null : <span className="wk-choice-label" aria-hidden>{label}</span>}
      <div>
        {of.map(({ id, name, mark }) => (
          <button key={id} type="button" role="radio" aria-checked={id === at} data-choice={id} onClick={() => id !== at && onPick(id)}>
            {mark}
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
