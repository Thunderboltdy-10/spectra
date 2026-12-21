/** Ten seconds for a document to open and its figures to draw, then it is left alone. */
const ATTEMPTS = 40;
const EVERY_MS = 250;
/** Ticks without movement before the page counts as settled. */
const SETTLED = 6;
const TAKES_OVER = ["wheel", "pointerdown", "keydown", "touchstart"] as const;

/**
 * Opens a document at one block, and keeps that block in view while the figures
 * above it are still finding their height. The person scrolling, pressing or
 * typing ends it at once. Returns how to call it off.
 */
export function revealPlace(region: string) {
  let left = ATTEMPTS;
  let still = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    for (const event of TAKES_OVER) window.removeEventListener(event, stop, true);
  };
  const look = () => {
    timer = null;
    const block = [...document.querySelectorAll<HTMLElement>(".ProseMirror [data-block-id]")].find((each) => each.dataset.blockId === region);
    if (block) {
      const before = block.getBoundingClientRect().top;
      block.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
      still = Math.abs(block.getBoundingClientRect().top - before) < 1 ? still + 1 : 0;
    }
    left -= 1;
    if (left <= 0 || still >= SETTLED) return stop();
    timer = setTimeout(look, EVERY_MS);
  };
  for (const event of TAKES_OVER) window.addEventListener(event, stop, true);
  look();
  return stop;
}
