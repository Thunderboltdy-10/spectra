import type { RefObject } from "react";

/*
 * The lines between a connection's mark and what it brings: something goes
 * along one as light, with the icon of what it is riding on it.
 */

const EASE = "cubic-bezier(0.45, 0.05, 0.45, 1)";

/** Sends something along the line to `to`, or `back` to the mark; resolves as it gets there. */
export async function along(stage: HTMLElement | null, to: string, back = false) {
  const lines = stage?.querySelector<SVGSVGElement>(".cn-lines");
  const line = lines?.querySelector<SVGPathElement>(`[data-line="${to}"] [data-light]`);
  const path = line?.getAttribute("d");
  if (!stage || !line || !path || lines?.checkVisibility() === false) return;
  const nudge = (node?: HTMLElement | null) => node?.animate([{ scale: 1 }, { scale: 1.1, offset: 0.35 }, { scale: 1 }], { duration: 460, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" });
  const hub = stage.querySelector<HTMLElement>("[data-hub] > *");
  if (!back) nudge(hub);
  const rider = stage.querySelector<HTMLElement>(`[data-rider="${to}"]`);
  if (rider) {
    rider.style.offsetPath = `path("${path}")`;
    const [start, near, far, end] = back ? ["100%", "88%", "10%", "0%"] : ["0%", "10%", "90%", "100%"];
    rider.animate(
      [
        { offsetDistance: start, opacity: 0, transform: "scale(0.4)" },
        { offsetDistance: near, opacity: 1, transform: "scale(1)", offset: 0.14 },
        { offsetDistance: far, opacity: 1, transform: "scale(1)", offset: 0.9 },
        { offsetDistance: end, opacity: 0, transform: "scale(0.6)" },
      ],
      { duration: 820, easing: EASE },
    );
  }
  const [a, b] = back ? [-100, 26] : [26, -100];
  await line.animate([{ strokeDashoffset: a, opacity: 1 }, { strokeDashoffset: b, opacity: 1 }], { duration: 760, easing: EASE }).finished.catch(() => undefined);
  nudge(back ? hub : stage.querySelector<HTMLElement>(`[data-branch="${to}"] [data-port] [data-icon]`));
}

/** Where something is as laid out, whatever is moving it just then. */
export function boxOf(node: HTMLElement, stage: HTMLElement) {
  let left = 0;
  let top = 0;
  for (let each: HTMLElement | null = node; each && each !== stage; each = each.offsetParent as HTMLElement | null) {
    left += each.offsetLeft;
    top += each.offsetTop;
  }
  return { left, top, width: node.offsetWidth, height: node.offsetHeight, right: left + node.offsetWidth, bottom: top + node.offsetHeight, x: left + node.offsetWidth / 2, y: top + node.offsetHeight / 2 };
}

/** Draws again whenever the stage or a part of it takes another size. */
export function drawn(stageRef: RefObject<HTMLElement | null>, draw: (stage: HTMLElement, hub: HTMLElement) => void) {
  const stage = stageRef.current;
  const hub = stage?.querySelector<HTMLElement>("[data-hub]");
  if (!stage || !hub) return;
  const again = () => draw(stage, hub);
  again();
  const sized = new ResizeObserver(again);
  sized.observe(stage);
  for (const branch of stage.querySelectorAll("[data-branch]")) sized.observe(branch);
  return () => sized.disconnect();
}
