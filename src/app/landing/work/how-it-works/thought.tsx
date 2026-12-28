"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

/*
 * A scene's heading and the line under it. The words come up one after another
 * out of the scene's two colours, all of them in half a second.
 */

/** The two colours a scene is told in: its words take them at once, the paper behind the page as it is reached. */
export const tone = (a: string, b: string) => ({ "data-tone": `${a} ${b}`, style: { "--wk-a": a, "--wk-b": b } as CSSProperties });

/**
 * The paper takes the colours of the scene being read. Only the paper: a colour
 * turning on the page itself would restyle every open editor on each frame. It
 * looks a few times a second, not on every scroll, because looking lays the page out.
 */
export function usePaper(root: RefObject<HTMLElement | null>, light: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let timer = 0;
    const look = () => {
      timer = 0;
      const paper = light.current;
      const middle = window.innerHeight * 0.55;
      const here = [...(root.current?.querySelectorAll<HTMLElement>("[data-tone]") ?? [])].filter((node) => node.getBoundingClientRect().top <= middle).at(-1);
      const [a, b] = here?.dataset.tone?.split(" ") ?? [];
      if (!paper || !a || !b || paper.dataset.at === here?.dataset.tone) return;
      paper.dataset.at = here?.dataset.tone;
      paper.style.setProperty("--wk-a", a);
      paper.style.setProperty("--wk-b", b);
    };
    const onScroll = () => void (timer ||= window.setTimeout(look, 200));
    look();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
    };
  }, [root, light]);
}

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
      // Whatever is above the window counts as reached, so a quick scroll past one never leaves it unwritten.
      { rootMargin: "100000px 0px -6% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const words = text.split(" ");
  return (
    <div ref={ref} className="hw-thought" data-seen={seen || undefined}>
      <h2 id={id} aria-label={text}>
        <span aria-hidden>
          {words.map((word, index) => (
            <span key={index}>
              <span className="hw-word" style={{ "--i": index, "--hue": index * 2 < words.length ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>{word}</span>{" "}
            </span>
          ))}
        </span>
      </h2>
      {children ? <p>{children}</p> : null}
    </div>
  );
}
