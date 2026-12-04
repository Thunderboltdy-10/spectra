"use client";

import { useLayoutEffect, useRef, useState } from "react";

/*
 * What someone asked, as it sits in a conversation. A long prompt is kept to
 * about half the window: it scrolls inside, fades at the edge that has more,
 * and opens in full on request. Nothing is ever cut from what was sent.
 */
export function UserPromptText({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(false);
  const [edges, setEdges] = useState({ above: false, below: false });

  const measure = () => {
    const el = box.current;
    if (!el) return;
    setTall(el.scrollHeight > el.clientHeight + 2 || open);
    setEdges({ above: el.scrollTop > 2, below: el.scrollTop + el.clientHeight < el.scrollHeight - 2 });
  };

  useLayoutEffect(() => {
    measure();
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, open]);

  return (
    <>
      <div
        ref={box}
        className="user-prompt-text"
        data-open={open || undefined}
        data-above={!open && edges.above ? "" : undefined}
        data-below={!open && edges.below ? "" : undefined}
        onScroll={measure}
        tabIndex={tall && !open ? 0 : undefined}
      >
        {text}
      </div>
      {tall ? (
        <button type="button" className="user-prompt-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </>
  );
}
