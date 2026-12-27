/*
 * From the map to the section about one connection. Its mark leaves the map
 * and goes with the page, and lands as the mark that section grows from.
 */

const flights = new Map<string, Promise<void>>();
/** Resolves once the mark on its way to `id`, if there is one, is there. */
export const landing = (id: string) => flights.get(id) ?? Promise.resolve();

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (q: number) => (q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2);
const HEADER = 76;

const topOf = (id: string) => {
  const section = document.getElementById(id) ?? document.querySelector(`[data-place="${id}"]`);
  if (!section) return null;
  // The words are what to read first, so the page stops a little over them.
  const words = section.querySelector("h2") ?? section;
  return Math.max(0, words.getBoundingClientRect().top + window.scrollY - HEADER - 44);
};
const markOf = (id: string) => document.querySelector<HTMLElement>(`[data-of="${id}"] [data-hub] > .cx-tile`);

export function jump(id: string) {
  const top = topOf(id);
  if (top !== null) window.scrollTo({ top, behavior: "instant" });
}

export function travelTo(id: string, mark?: Element | null) {
  if (topOf(id) === null) return;
  window.history.replaceState(window.history.state, "", `#${id}`);
  if (calm()) return jump(id);
  const from = mark?.getBoundingClientRect();
  const copy = mark?.cloneNode(true) as HTMLElement | undefined;
  if (copy && from) {
    Object.assign(copy.style, { position: "fixed", left: "0", top: "0", zIndex: "60", margin: "0", transformOrigin: "0 0", pointerEvents: "none", transition: "none" });
    document.querySelector(".cn-root")?.append(copy);
  }
  let landed = () => {};
  flights.set(id, new Promise<void>((resolve) => (landed = resolve)));
  const start = performance.now();
  const y = window.scrollY;
  const ms = Math.min(1500, 900 + Math.abs((topOf(id) ?? 0) - y) * 0.09);
  let stopped = false;
  const stop = () => void (stopped = true);
  window.addEventListener("wheel", stop, { once: true, passive: true });
  window.addEventListener("touchstart", stop, { once: true, passive: true });
  window.addEventListener("keydown", stop, { once: true });
  const step = (now: number) => {
    const q = stopped ? 1 : Math.min(1, (now - start) / ms);
    // Read each time: the sections on the way come in as the page passes them.
    if (!stopped) window.scrollTo({ top: y + ((topOf(id) ?? y) - y) * ease(q), behavior: "instant" });
    const goal = markOf(id);
    if (goal) goal.style.visibility = q < 1 ? "hidden" : "";
    if (copy && from) {
      const to = goal?.getBoundingClientRect() ?? { left: window.innerWidth / 2 - 42, top: window.innerHeight * 0.6, width: 84 };
      const at = ease(q);
      const lift = Math.sin(Math.PI * q) * 0.35;
      const size = (from.width + (to.width - from.width) * at) * (1 + lift);
      copy.style.transform = `translate(${from.left + (to.left - from.left) * at}px, ${from.top + (to.top - from.top) * at}px) scale(${size / from.width})`;
    }
    if (q < 1) return void requestAnimationFrame(step);
    copy?.remove();
    // Parts over it may still be taking their room: hold it in place until they have, or a hand moves the page.
    const settle = () => {
      const top = topOf(id);
      if (!stopped && performance.now() - now < 1400) {
        if (top !== null && Math.abs(top - window.scrollY) > 1) window.scrollTo({ top, behavior: "instant" });
        return void requestAnimationFrame(settle);
      }
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
    requestAnimationFrame(settle);
    landed();
    flights.delete(id);
    const words = document.getElementById(`cn-${id}`);
    if (!words) return;
    words.tabIndex = -1;
    words.focus({ preventScroll: true });
  };
  requestAnimationFrame(step);
}
