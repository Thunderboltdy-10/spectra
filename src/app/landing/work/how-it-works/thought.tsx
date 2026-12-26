"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/*
 * What a student says to themselves, typed the way they would, and under it
 * one line on what Spectra does about it.
 */

/** The two colours a scene is told in: its words take them at once, the paper behind the page as it is reached. */
export const tone = (a: string, b: string) => ({ "data-tone": `${a} ${b}`, style: { "--wk-a": a, "--wk-b": b } as CSSProperties });

export function Thought({ id, text, children }: { id: string; text: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        setSeen(true);
      },
      { rootMargin: "0px 0px -18% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  let letter = 0;
  return (
    <div ref={ref} className="hw-thought" data-seen={seen || undefined} style={{ "--letters": text.length } as CSSProperties}>
      <h2 id={id} aria-label={text}>
        <span aria-hidden>
          {text.split(" ").map((word, index) => (
            <span key={index}>
              <span className="hw-word">
                {[...word].map((each) => {
                  const at = letter++;
                  return <i key={at} style={{ "--i": at } as CSSProperties}>{each}</i>;
                })}
              </span>{" "}
            </span>
          ))}
        </span>
      </h2>
      {children ? <p>{children}</p> : null}
    </div>
  );
}
