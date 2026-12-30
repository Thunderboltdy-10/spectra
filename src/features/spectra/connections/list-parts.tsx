"use client";

import type { ReactNode } from "react";
import type { LineState } from "./model";

/* The right side of every row in "Your connections". */

export function State({ line, word, title }: { line: LineState; word: string; title?: string }) {
  return (
    <span className="cx-list-state" data-line={line} title={title}>
      <span className="cx-list-dot" aria-hidden />
      {word}
    </span>
  );
}

/**
 * The right of a row, in columns every row keeps whether it has them or not:
 * Add, then Open or Connect, so each sits under the one above it.
 */
export function Acts({ add, act }: { add?: ReactNode; act?: ReactNode }) {
  return (
    <span className="cx-list-acts">
      <span className="cx-list-slot" data-slot="add">
        {add}
      </span>
      <span className="cx-list-slot" data-slot="act">
        {act}
      </span>
    </span>
  );
}
