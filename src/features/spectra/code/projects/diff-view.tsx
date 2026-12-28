"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { readDiff, type DiffLine } from "./diff";

/** Lines drawn together: the browser leaves out the blocks that are out of sight. */
const BLOCK = 80;
/** From here on, a block isn't made until it comes near. A line is one row high, so its place is known before. */
const LONG = 10;
const ROW = 20;
/** A scroller inside the page is widened by its own margin, not by the page's. */
const NEAR: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: "1600px 0px", scrollMargin: "1600px 0px" };
const SIGN = { same: " ", added: "+", removed: "-", gap: " " } as const;

const Lines = memo(function Lines({ lines, numbered, later }: { lines: readonly DiffLine[]; numbered: boolean; later: boolean }) {
  const block = useRef<HTMLDivElement>(null);
  const [made, setMade] = useState(!later);
  useEffect(() => {
    if (made || !block.current) return;
    const near = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && setMade(true), NEAR);
    near.observe(block.current);
    return () => near.disconnect();
  }, [made]);
  const height = lines.length * ROW;
  return (
    <div ref={block} className="code-diff-block" style={made ? { containIntrinsicHeight: `auto ${height}px` } : { height }}>
      {(made ? lines : []).map((line, index) =>
        line.kind === "gap" ? (
          <div key={index} className="code-diff-gap">{line.text || "⋯"}</div>
        ) : (
          <div key={index} className="code-diff-line" data-kind={line.kind}>
            {numbered ? <span className="code-diff-number" aria-hidden>{line.after ?? line.before}</span> : null}
            <span className="code-diff-sign" aria-label={line.kind === "added" ? "Added" : line.kind === "removed" ? "Removed" : undefined}>{SIGN[line.kind]}</span>
            <span className="code-diff-text">{line.text || " "}</span>
          </div>
        ),
      )}
    </div>
  );
});

export const DiffView = memo(function DiffView({ diff, label }: { diff: string; label: string }) {
  const blocks = useMemo(() => {
    const lines = readDiff(diff);
    return Array.from({ length: Math.ceil(lines.length / BLOCK) }, (_, index) => lines.slice(index * BLOCK, (index + 1) * BLOCK));
  }, [diff]);
  const numbered = blocks.some((lines) => lines.some((line) => (line.after ?? line.before) !== undefined));
  return (
    <div className="code-diff" role="region" aria-label={`Changes in ${label}`} tabIndex={0}>
      <div className="code-diff-lines">
        {blocks.map((lines, index) => <Lines key={index} lines={lines} numbered={numbered} later={blocks.length > LONG && index > 1} />)}
      </div>
    </div>
  );
});
