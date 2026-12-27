"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";

/*
 * The lines between the apps and the window they are joined to. What goes
 * from one to the other goes along its line, either way.
 */

type Line = { id: string; d: string };

/**
 * Draws a line from each `[data-app]` on the stage to its `[data-hub]`, and
 * draws it again whenever either is somewhere else.
 */
export function useLines(stageRef: RefObject<HTMLElement | null>) {
  const [lines, setLines] = useState<Line[]>([]);
  const svgRef = useRef<SVGSVGElement>(null);
  const shade = useId().replace(/[^a-z0-9]/gi, "");
  useEffect(() => {
    const stage = stageRef.current;
    const hub = stage?.querySelector<HTMLElement>("[data-hub]");
    if (!stage || !hub) return;
    // Read from the page as it is laid out, not as it is shown: the stage tips up as it comes.
    const boxOf = (node: HTMLElement) => {
      let left = 0;
      let top = 0;
      for (let each: HTMLElement | null = node; each && each !== stage; each = each.offsetParent as HTMLElement | null) {
        left += each.offsetLeft;
        top += each.offsetTop;
      }
      return { left, top, width: node.offsetWidth, height: node.offsetHeight };
    };
    const draw = () => {
      const to = boxOf(hub);
      const apps = [...stage.querySelectorAll<HTMLElement>("[data-app]")].map((node) => ({ id: node.dataset.app!, box: boxOf(node.querySelector<HTMLElement>("[data-tile]") ?? node) }));
      const down = apps.every(({ box }) => box.top + box.height <= to.top);
      const side = (left: boolean) => apps.filter(({ box }) => (box.left < to.left) === left);
      setLines(
        apps.map(({ id, box }, index) => {
          if (down) {
            const x = box.left + box.width / 2;
            const y = box.top + box.height + 4;
            const end = to.left + to.width * (0.2 + (0.6 * index) / Math.max(1, apps.length - 1));
            const bend = (to.top - y) * 0.6;
            return { id, d: `M${x} ${y} C${x} ${y + bend} ${end} ${to.top - bend} ${end} ${to.top}` };
          }
          const left = box.left < to.left;
          const own = side(left);
          const y = box.top + box.height / 2;
          const x = left ? box.left + box.width + 6 : box.left - 6;
          const end = left ? to.left : to.left + to.width;
          const at = own.findIndex((each) => each.id === id);
          const land = to.top + to.height * (0.36 + (0.28 * at) / Math.max(1, own.length - 1));
          const bend = (end - x) * 0.62;
          return { id, d: `M${x} ${y} C${x + bend} ${y} ${end - bend} ${land} ${end} ${land}` };
        }),
      );
    };
    draw();
    const sized = new ResizeObserver(draw);
    sized.observe(stage);
    sized.observe(hub);
    return () => sized.disconnect();
  }, [stageRef]);

  /** Sends light along a line: from the app to the window, or `back`. Resolves as it gets there. */
  const send = useCallback(async (id: string, { back = false, ms = 620, riders = [] }: { back?: boolean; ms?: number; riders?: HTMLElement[] } = {}) => {
    const paths = svgRef.current?.querySelectorAll<SVGPathElement>(`[data-line="${id}"] [data-light]`);
    if (!paths?.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = back ? -100 : 34;
    const to = back ? 34 : -100;
    // Things that go with it ride the same line, one behind another.
    riders.forEach((rider, index) => {
      rider.style.offsetPath = `path("${paths[0]!.getAttribute("d")}")`;
      rider.animate(
        [
          { offsetDistance: "0%", opacity: 0, scale: 0.5 },
          { offsetDistance: "14%", opacity: 1, scale: 1, offset: 0.16 },
          { offsetDistance: "94%", opacity: 1, scale: 1, offset: 0.92 },
          { offsetDistance: "100%", opacity: 0, scale: 0.7 },
        ],
        { duration: ms + 260, delay: index * 130, easing: "cubic-bezier(0.45, 0.05, 0.5, 1)" },
      );
    });
    await Promise.all([...paths].map((path) => path.animate([{ strokeDashoffset: from, opacity: 1 }, { strokeDashoffset: to, opacity: 1 }], { duration: ms, easing: "cubic-bezier(0.45, 0.05, 0.45, 1)" }).finished.catch(() => undefined)));
  }, []);

  const drawn = useMemo(
    () => (
      <svg ref={svgRef} className="cn-lines" aria-hidden>
        <defs>
          <filter id={shade} x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="5" /></filter>
        </defs>
        {lines.map(({ id, d }) => (
          <g key={id} data-line={id}>
            <path d={d} className="cn-line" />
            <path d={d} pathLength={100} className="cn-line-light" data-light="" data-soft="" filter={`url(#${shade})`} />
            <path d={d} pathLength={100} className="cn-line-light" data-light="" />
          </g>
        ))}
      </svg>
    ),
    [lines, shade],
  );
  return { drawn, send };
}
