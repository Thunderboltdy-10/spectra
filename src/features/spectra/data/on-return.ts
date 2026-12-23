/**
 * Runs when someone comes back to this tab. A return is both a focus and a
 * visibility change, and flicking between two windows is many of them: one
 * run covers all that arrive within `every`. Returns the way to stop.
 */
export function onReturn(run: () => void, every = 2_000): () => void {
  let last = -Infinity;
  const back = () => {
    if (document.visibilityState !== "visible" || Date.now() - last < every) return;
    last = Date.now();
    run();
  };
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  return () => {
    window.removeEventListener("focus", back);
    document.removeEventListener("visibilitychange", back);
  };
}
