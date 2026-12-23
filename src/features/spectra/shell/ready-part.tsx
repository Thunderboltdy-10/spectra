"use client";

import { lazy, Suspense, useState, type ComponentType } from "react";

type Part<Props extends object> = ComponentType<Props> & {
  /** Reads the code now, so what is drawn later is drawn whole. */
  prepare: () => Promise<void>;
};

/**
 * A part of the page whose code is read apart, as next/dynamic does, but drawn
 * at once when that code is here already. React keeps the placeholder of a part
 * that waits for a moment (300 ms) each time, even for code that has arrived,
 * and an artifact opens through three of them, one inside the other.
 */
export function readyPart<Props extends object>(load: () => Promise<ComponentType<Props>>, Loading: ComponentType): Part<Props> {
  let ready: ComponentType<Props> | null = null;
  let reading: Promise<{ default: ComponentType<Props> }> | null = null;
  const read = () =>
    (reading ??= load().then(
      (part) => {
        ready = part;
        return { default: part };
      },
      (error: unknown) => {
        reading = null;
        throw error;
      },
    ));
  const Waiting = lazy(read) as unknown as ComponentType<Props>;
  function ReadyPart(props: Props) {
    // Chosen once: another component in its place would start what is open in it again.
    const [Ready] = useState(() => ready);
    if (Ready) return <Ready {...props} />;
    return (
      <Suspense fallback={<Loading />}>
        <Waiting {...props} />
      </Suspense>
    );
  }
  // A file that didn't come is asked for again when the part is drawn, which is where its failure shows.
  return Object.assign(ReadyPart, { prepare: () => read().then(() => undefined, () => undefined) });
}

/** Once the page has settled, reads what a person is likely to open next. Not on a connection that is short or saved. */
export function whenSettled(prepare: () => void) {
  const { saveData } = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection ?? {};
  if (saveData) return () => undefined;
  let idle = 0;
  const later = setTimeout(() => {
    if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(prepare, { timeout: 4_000 });
    else prepare();
  }, 1_200);
  return () => {
    clearTimeout(later);
    if (idle) window.cancelIdleCallback(idle);
  };
}
